// resolveName base-claim fallback (0.2.55 change, first pinned 0.2.56): the recipient path for
// "send to a .csd name" fetches the UNTRUSTED base claim from the primary resolver and, on a
// primary outage (network error / 5xx), falls back to clarvis, accepting only a POSITIVE answer
// from the fallback (a 404 from a degraded second source must NOT definitively claim "not
// registered"). The SPV verifyName step stays the trust anchor either way; here it is offline in
// every case, so every result must carry verified:false; these tests pin the SOURCE-SELECTION
// logic, not the trust. Money path: a wrong answer here routes a send.
import "./helpers/backup-host.mjs";
import { Wallet } from "../src/core/wallet.js";
import { memoryStore } from "../src/core/storage.js";
import { BACKUP_FIRST_MS } from "../src/core/hosts.ts";

let pass = 0, fail = 0;
const check = (n, c) => { c ? pass++ : (fail++, console.error("  ✗ " + n)); if (c) console.log("  ✓ " + n); };

const ADDR = "0x" + "ab".repeat(20);
// URL-routed stub: `primary` / `clarvis` are handlers for the respective /cairnx/resolve hits;
// everything else (the SPV verify machinery, name-history, headers) gets a hard failure so
// verifyName degrades to its caught "verification unavailable" path, deliberately: these tests
// isolate base-claim source selection.
function mkResolveStub({ primary, clarvis }) {
  const stats = { primary: 0, clarvis: 0 };
  const wrapped = async (url) => {
    const u = String(url);
    if (u.includes("/cairnx/resolve/")) {
      if (u.includes("clarvis.")) { stats.clarvis++; return clarvis(); }
      stats.primary++; return primary();
    }
    return { ok: false, status: 500, json: async () => ({}) };
  };
  return { fetch: wrapped, stats };
}
const okBody = (extra = {}) => ({ ok: true, status: 200, json: async () => ({ addr: ADDR, via: "nset", owner: ADDR, ...extra }) });
// the resolver's own "not registered" body (csd-sdk replica readResolve; ok false and the name since 2026-06)
const s404 = () => ({ ok: false, status: 404, json: async () => ({ ok: false, error: "unregistered name", name: "alice" }) });
const s500 = () => ({ ok: false, status: 500, json: async () => ({ error: "boom" }) });
const boom = () => { throw new Error("network down"); };

const origFetch = globalThis.fetch;
try {
  // Each case is its own scenario: the clock moves past the hosts' 60 s windows (hosts.ts keeps them for the worker), so
  // a window a case's offline name check opened (its 500s on the light source's reads) does not order the next case's
  // /resolve.
  const realNow = Date.now;
  let skew = 0;
  Date.now = () => realNow() + skew;
  const mkWallet = async () => { skew += BACKUP_FIRST_MS + 1_000; const w = new Wallet({ local: memoryStore() }); await w.create("super-secret-pw"); return w; };

  // 1. healthy primary answers; clarvis is never consulted
  {
    const { fetch, stats } = mkResolveStub({ primary: okBody, clarvis: okBody });
    globalThis.fetch = fetch;
    const w = await mkWallet();
    const r = await w.resolveName("alice");
    check("healthy primary resolves (addr surfaced, verified:false, SPV offline here)", r.ok === true && r.addr === ADDR && r.verified === false);
    check("fallback not consulted when the primary answers", stats.clarvis === 0 && stats.primary === 1);
  }
  // 2. a primary 404 refuses only when clarvis does not know the name either (the owner's decision of 2026-11-28, the
  // WL3 design note's section 9 item 5): clarvis answering gives its address, unverified (SPV offline here)
  {
    const { fetch, stats } = mkResolveStub({ primary: s404, clarvis: s404 });
    globalThis.fetch = fetch;
    const w = await mkWallet();
    const r = await w.resolveName("alice");
    check("primary 404 and clarvis 404: 'not registered'", r.ok === false && /not registered/.test(String(r.error)) && stats.clarvis === 1);
    const two = mkResolveStub({ primary: s404, clarvis: okBody });
    globalThis.fetch = two.fetch;
    const r2 = await (await mkWallet()).resolveName("alice");
    check("primary 404, clarvis knows the name: its address, unverified, not a refusal", r2.ok === true && r2.addr === ADDR && r2.verified === false && two.stats.clarvis === 1);
  }
  // 3. primary 5xx → clarvis positive answer accepted (outage no longer blocks every name send)
  {
    const { fetch, stats } = mkResolveStub({ primary: s500, clarvis: okBody });
    globalThis.fetch = fetch;
    const w = await mkWallet();
    const r = await w.resolveName("alice");
    check("primary 5xx falls back to a positive clarvis answer", r.ok === true && r.addr === ADDR && stats.clarvis === 1);
  }
  // 4. primary network-dead → clarvis positive answer accepted
  {
    const { fetch } = mkResolveStub({ primary: boom, clarvis: okBody });
    globalThis.fetch = fetch;
    const w = await mkWallet();
    const r = await w.resolveName("alice");
    check("primary network error falls back to clarvis", r.ok === true && r.addr === ADDR);
  }
  // 5. clarvis 404 during a primary outage is NOT trusted as 'not registered': a retryable failure
  {
    const { fetch } = mkResolveStub({ primary: s500, clarvis: s404 });
    globalThis.fetch = fetch;
    const w = await mkWallet();
    const r = await w.resolveName("alice");
    check("fallback 404 stays a retryable 'name lookup failed' (never definitive)", r.ok === false && /name lookup failed/.test(String(r.error)) && !/not registered/.test(String(r.error)));
  }
  // 6. both sources down → honest retryable failure
  {
    const { fetch } = mkResolveStub({ primary: boom, clarvis: boom });
    globalThis.fetch = fetch;
    const w = await mkWallet();
    const r = await w.resolveName("alice");
    check("both sources down → 'name lookup failed'", r.ok === false && /name lookup failed/.test(String(r.error)));
  }
  // 7. a served lapse via the fallback, with the wallet's check offline: no address is a refusal ([A5]); with one, the
  //    [A4] caution on it (the wallet could not check the lapse; a caution with a second click, not a refusal)
  {
    const { fetch } = mkResolveStub({ primary: s500, clarvis: () => okBody({ lapsed: true, addr: undefined }) });
    globalThis.fetch = fetch;
    const w = await mkWallet();
    const r = await w.resolveName("alice");
    check("lapsed lease via the fallback without an address refuses", r.ok === false && /has no address/.test(String(r.error)));
    const s2 = mkResolveStub({ primary: s500, clarvis: () => okBody({ lapsed: true, addr: ADDR }) });
    globalThis.fetch = s2.fetch;
    const r2 = await (await mkWallet()).resolveName("alice");
    check("lapsed lease via the fallback with an address: the unconfirmed-lapse caution on it, not verified", r2.ok === true && r2.lapseUnconfirmed === true && r2.verified === false && r2.addr === ADDR.toLowerCase());
  }
  // 8. a fallback answer with no usable address refuses (no silent empty-addr acceptance): it is that host's malformed
  //    reply, so with the main host down no host answered
  {
    const { fetch } = mkResolveStub({ primary: s500, clarvis: () => ({ ok: true, status: 200, json: async () => ({ owner: ADDR }) }) });
    globalThis.fetch = fetch;
    const w = await mkWallet();
    const r = await w.resolveName("alice");
    check(`fallback answer without an addr refuses (${r.error})`, r.ok === false && r.error === "name lookup failed");
  }
} finally {
  globalThis.fetch = origFetch;
}

console.log(`\nresolve-fallback: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
