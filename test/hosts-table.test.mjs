// askHosts (src/core/hosts.ts) against synthetic hosts on a virtual clock: two defaults and a user's server U. Every cell
// of TABLE, for both values of `first`; the timings of the order (HEDGE_MS, U_WAIT_MS); what reaches U while a default
// answers; the deciding host carried with the value; the main host last among the defaults after it failed; a reply
// the table does not name; and that neither askHosts nor netFetch can read storage.
//   (1) the cell walk, defaults' replies varied, U answering: per kind and class, who is asked when and what decides.
//   (2) U's reply varied with `first: "user"`: an answer decides, any other reply asks the defaults at once.
//   (3) every default blackholed: U is asked at U_WAIT_MS and decides; every default busy: U is asked for no
//       unprovable read and is no sole party for names.
//   (4) `first: "user"` with U blackholed: the main host at HEDGE_MS, U never asked again.
//   (5) healthy defaults and a recording U: U is asked only for names.
//   (6) the order among the defaults: the second default at HEDGE_MS; after the main host failed, it is asked last
//       until it answers again.
//   (7) a reply of no class the table names rejects; the table's shape (three kinds); askHosts takes no submit or
//       fixed kind; the import closures hold no storage module.
//   (8) names: a slower user's server gets HEDGE_MS past the last default reply, then the parties return without it.
//   (9) a proven read opens the main-host-last window only on the main host's transport, timeout, redirect or 5xx.
//   (10) the note's rule with mixed replies (A6): 900 combinations of classes for A1, A2 and U, three kinds, both orders.
//   (11) replyOfError: each NetError class, a StatusError 5xx or 4xx with and without Retry-After, a SyntaxError, a
//       TimeoutError or AbortError of the vendored client's own timer (no answer), a reader's TypeError (malformed).
//   (12) nothing left to ask: no host fails at once for every kind and order; a user's server alone is asked at once.
// Mutations (each in a copy, each red): TABLE.unprovable.busy or .malformed as "next" (1, 3, 10); a submit or fixed
// kind admitted again (7); names waiting on every pending host (8); a proven read opening the window on any non-answer
// (9); no U_WAIT timer (3); the defaults asked with U at once for an unprovable read (4); U's busy ending the read (2,
// 10); `first` admitted for names (1); U asked in the hedge chain for an unprovable read (5); the host dropped from a
// decided value (1, 3); `import "./storage.js"` in hosts.ts or net.ts (7); a 4xx read as 5xx, a cap as transport (11);
// no settling when nothing was asked (12).
// Run: npx tsx test/hosts-table.test.mjs   (offline, virtual time)
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== askHosts: the predicate table and the order ===");

// The virtual clock: askHosts reads setTimeout, clearTimeout and Date.now when it runs.
let now = 0, seq = 0;
const timers = new Map();
const realSetImmediate = setImmediate;
globalThis.setTimeout = (f, ms = 0) => { const id = ++seq; timers.set(id, { at: now + Math.max(0, ms), f }); return id; };
globalThis.clearTimeout = (id) => { timers.delete(id); };
const T0 = 1_800_000_000_000;
Date.now = () => T0 + now;
const settle = () => new Promise((r) => realSetImmediate(r));
async function runUntil(end) {
  for (;;) {
    await settle(); await settle();
    let next;
    for (const [id, t] of timers) if (t.at <= end && (!next || t.at < next[1].at)) next = [id, t];
    if (!next) break;
    timers.delete(next[0]);
    now = next[1].at;
    next[1].f();
  }
  now = end;
}

const { askHosts, replyOfError, TABLE, HEDGE_MS, U_WAIT_MS, BACKUP_FIRST_MS } = await import("../src/core/hosts.ts");
const { NetError, StatusError } = await import("../src/core/net.ts");

const A1 = { origin: "https://a1.test", zone: "a.test", machine: "m1", role: "default", clearsMarks: true };
const A2 = { origin: "https://a2.test", zone: "a.test", machine: "m2", role: "default", clearsMarks: false };
const U = { origin: "https://u.test", zone: "u.test", machine: "mu", role: "user", clearsMarks: false };
const HOSTS = [A1, A2, U];
const nameOf = (h) => (h === A1 ? "A1" : h === A2 ? "A2" : h === U ? "U" : "?");
const REPLY = {
  transport: { noAnswer: "transport" }, timeout: { noAnswer: "timeout" }, redirect: { noAnswer: "redirect" }, "5xx": { noAnswer: "5xx" },
  busy: { busy: 30 }, malformed: { wrong: "malformed" }, proof: { wrong: "proof" },
};
const replyOf = (cls, who) => (cls === "answer" ? { answer: who.toLowerCase() } : REPLY[cls]);

// One request. `script[name]` is a reply and its delay ({ reply, after }) or absent for a host that never answers.
async function scenario(kind, first, script, horizon = 30_000, hosts = HOSTS) {
  now += BACKUP_FIRST_MS + 1_000;   // leaves any window of an earlier scenario behind
  const t0 = now, asked = [];
  let result, error, at;
  askHosts(kind, first, (h) => {
    asked.push(`${nameOf(h)}@${now - t0}`);
    const s = script[nameOf(h)];
    return s ? new Promise((res) => setTimeout(() => res(s.reply), s.after ?? 10)) : new Promise(() => undefined);
  }, hosts).then((r) => { result = r; at = now - t0; }, (e) => { error = e; at = now - t0; });
  await runUntil(t0 + horizon);
  return { asked: asked.join(" "), result, error, at };
}
const show = (r) => (r.error ? `rejects (${r.error.message})` : r.result === undefined ? "pending" : JSON.stringify(r.result, (k, v) => (v === A1 ? "A1" : v === A2 ? "A2" : v === U ? "U" : v)));
const val = (r, v, h) => r.result?.value === v && r.result?.host === h;
const busyOf = (r, ...hs) => Array.isArray(r.result?.busy) && hs.every((h) => r.result.busy.includes(h));
const partiesOf = (r, ...hs) => Array.isArray(r.result?.parties) && r.result.parties.length === hs.length && hs.every((h) => r.result.parties.some((p) => p.host === h && p.value === nameOf(h).toLowerCase()));

// The WL3 design note's table (section 2, the default order), written out here as the oracle: the walk expects these
// cells, so a changed TABLE fails both the comparison and the walk.
const NOTE = {
  unprovable: { transport: "next", timeout: "next", redirect: "next", "5xx": "next", busy: "busy", malformed: "wrong", proof: "invalid", answer: "answer" },
  proven: { transport: "next", timeout: "next", redirect: "next", "5xx": "next", busy: "next", malformed: "next", proof: "next", answer: "answer" },
  names: { transport: "next", timeout: "next", redirect: "next", "5xx": "next", busy: "busy", malformed: "next", proof: "invalid", answer: "answer" },
};
check("(1) TABLE is the note's table, cell for cell", JSON.stringify(TABLE) === JSON.stringify(NOTE));

// (1) the cell walk
for (const kind of Object.keys(NOTE)) {
  for (const cls of Object.keys(NOTE[kind])) {
    const cell = NOTE[kind][cls];
    const logs = {};
    for (const first of ["defaults", "user"]) {
      const hedgedUser = first === "user" && (kind === "unprovable" || kind === "proven");
      // with "user", a hedged read reaches the defaults' cells once U failed
      const script = { A1: { reply: replyOf(cls, "A1") }, A2: { reply: replyOf(cls, "A2") }, U: { reply: hedgedUser ? REPLY.transport : { answer: "u" } } };
      const r = await scenario(kind, first, script);
      logs[first] = r.asked;
      const tag = `(1) ${kind} ${cls} [${cell}] first=${first}: asked ${r.asked}; ${show(r)}`;
      let ok;
      if (cell === "invalid") ok = !!r.error;
      else if (kind === "names") {
        ok = r.asked === "A1@0 A2@0 U@0" && (cell === "answer" ? partiesOf(r, A1, A2, U) : cell === "next" ? partiesOf(r, U) : busyOf(r, A1, A2) && !r.result.parties);
      } else if (first === "defaults") {
        ok = cell === "answer" ? r.asked === "A1@0" && val(r, "a1", A1)
          : cell === "next" ? r.asked === "A1@0 A2@10 U@20" && val(r, "u", U)
          : cell === "busy" ? r.asked === "A1@0 A2@10" && busyOf(r, A1, A2)
          : r.asked === "A1@0 A2@10" && r.result?.failed === true;
      } else {
        ok = cell === "answer" ? r.asked === "U@0 A1@10" && val(r, "a1", A1)
          : r.asked === "U@0 A1@10 A2@20" && (cell === "busy" ? busyOf(r, A1, A2) : r.result?.failed === true);
      }
      check(tag, ok);
    }
    if (kind === "names") check(`(1) ${kind} ${cls}: the same request log in both orders`, logs.defaults === logs.user);
  }
}

// (2) U's reply with first "user": an answer decides; any other reply asks the main host at once, and it decides
for (const kind of ["unprovable", "proven"]) {
  for (const cls of Object.keys(NOTE[kind])) {
    const cell = NOTE[kind][cls];
    const r = await scenario(kind, "user", { U: { reply: replyOf(cls, "U") }, A1: { reply: { answer: "a1" } }, A2: { reply: { answer: "a2" } } });
    const tag = `(2) ${kind}, U replies ${cls} [${cell}]: asked ${r.asked}; ${show(r)}`;
    if (cell === "invalid") check(tag, !!r.error);
    else if (cell === "answer") check(tag, r.asked === "U@0" && val(r, "u", U));
    else check(tag, r.asked === "U@0 A1@10" && val(r, "a1", A1));
  }
}

// (3) blackholed defaults, busy defaults
{
  const r = await scenario("unprovable", "defaults", { U: { reply: { answer: "u" } } });
  check(`(3) unprovable, every default blackholed: U asked at U_WAIT_MS (${U_WAIT_MS}) and decides: ${r.asked}; ${show(r)}`, r.asked === `A1@0 A2@${HEDGE_MS} U@${U_WAIT_MS}` && val(r, "u", U));
  const late = await scenario("unprovable", "defaults", { A1: { reply: REPLY.busy, after: 100 }, U: { reply: { answer: "u" } } });
  check(`(3) unprovable, the main host busy and the second blackholed: U is not asked at U_WAIT_MS: ${late.asked}`, late.asked === "A1@0 A2@100");
  for (const kind of ["unprovable", "names"]) {
    const b = await scenario(kind, "defaults", { A1: { reply: REPLY.busy }, A2: { reply: REPLY.busy }, U: { reply: { answer: "u" } } });
    check(`(3) ${kind}, every default busy: U decides nothing: asked ${b.asked}; ${show(b)}`, busyOf(b, A1, A2) && !b.result.value && !b.result.parties && (kind === "names" || !b.asked.includes("U")));
  }
  const bad = await scenario("unprovable", "defaults", { A1: { reply: REPLY.malformed }, A2: { reply: REPLY.malformed }, U: { reply: { answer: "u" } } });
  check(`(3) unprovable, every default malformed: the read fails and U is not asked: ${bad.asked}; ${show(bad)}`, bad.result?.failed === true && !bad.asked.includes("U"));
  const mixed = await scenario("names", "defaults", { A1: { reply: REPLY.busy }, A2: { reply: REPLY.transport }, U: { reply: { answer: "u" } } });
  check(`(3) names, one default busy and one down: U is no sole party: ${show(mixed)}`, busyOf(mixed, A1) && !mixed.result.parties);
}

// (4) first "user", U blackholed
{
  const r = await scenario("unprovable", "user", { A1: { reply: { answer: "a1" } }, A2: { reply: { answer: "a2" } } });
  check(`(4) unprovable, first=user, U blackholed: the main host at HEDGE_MS decides, U asked once: ${r.asked}; ${show(r)}`, r.asked === `U@0 A1@${HEDGE_MS}` && val(r, "a1", A1));
  const p = await scenario("proven", "user", { A2: { reply: { answer: "a2" } } });
  check(`(4) proven, first=user, U and the main host blackholed: the second default at 2 x HEDGE_MS: ${p.asked}`, p.asked === `U@0 A1@${HEDGE_MS} A2@${2 * HEDGE_MS}` && val(p, "a2", A2));
}

// (5) healthy defaults and a recording U
for (const kind of Object.keys(TABLE)) {
  const r = await scenario(kind, "defaults", { A1: { reply: { answer: "a1" }, after: 50 }, A2: { reply: { answer: "a2" }, after: 50 }, U: { reply: { answer: "u" } } });
  check(`(5) ${kind}, healthy defaults: U ${kind === "names" ? "is a party" : "is asked nothing"}: ${r.asked}`, kind === "names" ? r.asked.includes("U@0") : !r.asked.includes("U"));
}

// (6) the order among the defaults
{
  const r = await scenario("unprovable", "defaults", { A2: { reply: { answer: "a2" } } });
  check(`(6) the main host blackholed: the second default at HEDGE_MS decides: ${r.asked}`, r.asked === `A1@0 A2@${HEDGE_MS}` && val(r, "a2", A2));
  // within BACKUP_FIRST_MS of a failure of the main host, it is asked last; its answer ends that
  now += BACKUP_FIRST_MS + 1_000;
  const read = (script) => { const asked = []; let res; askHosts("unprovable", "defaults", (h) => { asked.push(nameOf(h)); const s = script[nameOf(h)]; return s ? new Promise((ok) => setTimeout(() => ok(s), 10)) : new Promise(() => undefined); }, HOSTS).then((x) => { res = x; }); return { asked, get res() { return res; } }; };
  const f = read({ A1: REPLY.transport, A2: { answer: "a2" } });
  await runUntil(now + 100);
  const g = read({ A1: { answer: "a1" }, A2: { answer: "a2" } });
  await runUntil(now + 100);
  const h = read({ A1: { answer: "a1" }, A2: { answer: "a2" } });
  await runUntil(now + 100);
  check(`(6) after the main host failed, the next read asks the second default first and the main host's answer ends it: ${f.asked} / ${g.asked} / ${h.asked}`,
    f.asked.join() === "A1,A2" && g.asked.join() === "A2" && g.res?.host === A2 && h.asked.join() === "A2");
  const i = read({ A1: { answer: "a1" } });
  await runUntil(now + 2 * HEDGE_MS);
  const j = read({ A1: { answer: "a1" }, A2: { answer: "a2" } });
  await runUntil(now + 100);
  check(`(6) the main host's late answer ends the window: ${i.asked} / ${j.asked}`, i.asked.join() === "A2,A1" && j.asked.join() === "A1");
}

// (8) names: once every default replied and one answered, a slower user's server gets HEDGE_MS more, then the parties
// return without it; with no default answer the request waits for it. Both orders.
for (const first of ["defaults", "user"]) {
  const both = { A1: { reply: { answer: "a1" }, after: 10 }, A2: { reply: { answer: "a2" }, after: 40 } };
  const slow = await scenario("names", first, { ...both, U: { reply: { answer: "u" }, after: 6_000 } });
  check(`(8) names first=${first}, U answering at 6,000 ms: the parties return at ${slow.at} ms (40 + HEDGE_MS) without U: ${show(slow)}`, slow.at === 40 + HEDGE_MS && partiesOf(slow, A1, A2));
  const inTime = await scenario("names", first, { ...both, U: { reply: { answer: "u" }, after: 1_000 } });
  check(`(8) names first=${first}, U answering at 1,000 ms: a party, the parties at ${inTime.at} ms: ${show(inTime)}`, inTime.at === 1_000 && partiesOf(inTime, A1, A2, U));
  const alone = await scenario("names", first, { A1: { reply: REPLY.transport }, A2: { reply: REPLY.transport }, U: { reply: { answer: "u" }, after: 6_000 } });
  check(`(8) names first=${first}, no default answer: the request waits for U (${alone.at} ms): ${show(alone)}`, alone.at === 6_000 && partiesOf(alone, U));
}

// (9) a proven read opens the main-host-last window only on the main host's transport, timeout, redirect or 5xx: a
// proof failure, a busy or a malformed answer there (which a hinted block can cause at will), or the second default
// answering first, leaves the next unprovable read on the main host first.
{
  const once = async (kind, script, ms) => {
    const asked = [];
    askHosts(kind, "defaults", (h) => { asked.push(nameOf(h)); const r = script[nameOf(h)]; return r ? new Promise((ok) => setTimeout(() => ok(r), 10)) : new Promise(() => undefined); }, [A1, A2]);
    await runUntil(now + ms);
    return asked.join(",");
  };
  for (const cls of ["proof", "busy", "malformed", "transport", "timeout", "redirect", "5xx"]) {
    now += BACKUP_FIRST_MS + 1_000;
    const proven = await once("proven", { A1: REPLY[cls], A2: { answer: "a2" } }, 100);
    const next = await once("unprovable", { A1: { answer: "a1" }, A2: { answer: "a2" } }, 100);
    const opens = ["transport", "timeout", "redirect", "5xx"].includes(cls);
    check(`(9) a proven read with the main host's ${cls}: asked ${proven}; the next unprovable read asks ${next}`, proven === "A1,A2" && next === (opens ? "A2" : "A1"));
  }
  now += BACKUP_FIRST_MS + 1_000;
  const slow = await once("proven", { A2: { answer: "a2" } }, 2 * HEDGE_MS);
  const after = await once("unprovable", { A1: { answer: "a1" }, A2: { answer: "a2" } }, 100);
  check(`(9) a proven read the second default answered first (main host silent): asked ${slow}; the next unprovable read asks ${after}`, slow === "A1,A2" && after === "A1");
}

// (10) the rule with mixed replies (the design note, A6), every assignment of five classes to A1 and A2 and of five or
// none to U, three kinds, both orders: 900 combinations. The expectation is the note's table written out here (after
// the note author's probe, drivers/pr1-askhosts-probe.mjs); it never reads TABLE.
{
  const CL = ["ans", "N", "Bz", "W", "P"];
  const R = { ans: (n) => ({ answer: n.toLowerCase() }), N: () => REPLY.transport, Bz: () => ({ busy: null }), W: () => REPLY.malformed, P: () => REPLY.proof };
  const agg = (rs) => { if (rs.some(([, c]) => c === "W")) return "failed"; const b = rs.filter(([, c]) => c === "Bz").map(([h]) => h).sort(); return b.length ? `busy:${b.join(",")}` : "failed"; };
  function rule(kind, first, a1, a2, u) {
    const d = [["A1", a1], ["A2", a2]], all = u ? [...d, ["U", u]] : d;
    const firstAns = (rs) => rs.find(([, c]) => c === "ans")?.[0];
    const asked = kind === "names" ? all
      : first === "user" && u ? (u === "ans" ? [["U", u]] : [["U", u], ...(a1 === "ans" ? [d[0]] : d)])
      : a1 === "ans" ? [d[0]] : d.every(([, c]) => c === "N") && u ? all : d;
    if (kind !== "proven" && asked.some(([, c]) => c === "P")) return "rejected";
    if (kind === "unprovable" && first === "defaults") {
      const fa = firstAns(d); if (fa) return `value:${fa}`;
      if (d.every(([, c]) => c === "N")) return !u ? "failed" : u === "ans" ? "value:U" : agg(all);
      return agg(d);
    }
    if (kind === "unprovable") { if (u === "ans") return "value:U"; const fa = firstAns(d); return fa ? `value:${fa}` : agg(all); }
    if (kind === "proven") { const fa = firstAns(first === "user" && u ? [["U", u], ...d] : all); return fa ? `value:${fa}` : "failed"; }
    const pd = d.filter(([, c]) => c === "ans").map(([h]) => h);
    if (pd.length) return `parties:${[...pd, ...(u === "ans" ? ["U"] : [])].join(",")}`;
    if (u === "ans") { const b = d.filter(([, c]) => c === "Bz").map(([h]) => h).sort(); return b.length ? `busy:${b.join(",")}` : "parties:U"; }
    const b = all.filter(([, c]) => c === "Bz").map(([h]) => h).sort(); return b.length ? `busy:${b.join(",")}` : "failed";
  }
  const shown = (r) => (r.error ? "rejected" : !r.result ? "pending" : "value" in r.result ? `value:${nameOf(r.result.host)}`
    : r.result.parties ? `parties:${r.result.parties.map((p) => nameOf(p.host)).join(",")}` : r.result.busy ? `busy:${r.result.busy.map(nameOf).sort().join(",")}` : "failed");
  let walked = 0;
  const differ = [];
  for (const kind of ["unprovable", "proven", "names"]) for (const first of ["defaults", "user"]) for (const a1 of CL) for (const a2 of CL) for (const u of [...CL, null]) {
    now += BACKUP_FIRST_MS + 1_000;
    const t0 = now, hosts = u ? [A1, A2, U] : [A1, A2], cls = { A1: a1, A2: a2, U: u };
    let result, error;
    askHosts(kind, first, (h) => Promise.resolve(R[cls[nameOf(h)]](nameOf(h))), hosts).then((x) => { result = x; }, (e) => { error = e; });
    await runUntil(t0 + 10_000);
    walked++;
    const want = rule(kind, first, a1, a2, u), got = shown({ result, error });
    if (want !== got) differ.push(`${kind} ${first} A1=${a1} A2=${a2} U=${u ?? "-"}: rule ${want}, built ${got}`);
  }
  check(`(10) ${walked} combinations, ${differ.length} differ from the note's rule${differ.length ? ": " + differ.slice(0, 3).join("; ") : ""}`, walked === 900 && differ.length === 0);
}

// (11) replyOfError: what an error a read throws is to the table. A cap is a malformed answer, so it ends an unprovable
// read rather than admitting the user's server; an origin refusal is no answer; a 4xx is busy, a 5xx no answer.
{
  const say = (r) => JSON.stringify(r);
  const res = (status, ra) => new Response(null, { status, headers: ra === null ? {} : { "retry-after": ra } });
  const cases = [
    ["NetError cap", new NetError("cap", "u", "m"), { wrong: "malformed" }],
    ["NetError origin", new NetError("origin", "u", "m"), { noAnswer: "transport" }],
    ["NetError transport", new NetError("transport", "u", "m"), { noAnswer: "transport" }],
    ["NetError timeout", new NetError("timeout", "u", "m"), { noAnswer: "timeout" }],
    ["NetError redirect", new NetError("redirect", "u", "m"), { noAnswer: "redirect" }],
    ["StatusError 503, Retry-After 30", new StatusError("/x", res(503, "30")), { noAnswer: "5xx" }],
    ["StatusError 500, no Retry-After", new StatusError("/x", res(500, null)), { noAnswer: "5xx" }],
    ["StatusError 429, Retry-After 30", new StatusError("/x", res(429, "30")), { busy: 30 }],
    ["StatusError 404, no Retry-After", new StatusError("/x", res(404, null)), { busy: null }],
    ["SyntaxError", new SyntaxError("Unexpected token"), { wrong: "malformed" }],
    ["the vendored client's own timer: a TimeoutError", new DOMException("signal timed out", "TimeoutError"), { noAnswer: "timeout" }],
    ["the vendored client's own timer: an AbortError", new DOMException("This operation was aborted", "AbortError"), { noAnswer: "timeout" }],
    ["a reader's TypeError on a wrong-shaped body", new TypeError("Cannot read properties of undefined"), { wrong: "malformed" }],
  ];
  for (const [name, e, want] of cases) check(`(11) replyOfError(${name}) is ${say(want)} (${say(replyOfError(e))})`, say(replyOfError(e)) === say(want));
}

// (12) nothing left to ask: an empty list settles failed at once; a user's server alone is asked at once in both orders
{
  for (const kind of ["unprovable", "proven", "names"]) {
    for (const first of ["defaults", "user"]) {
      const none = await scenario(kind, first, {}, 30_000, []);
      check(`(12) ${kind} first=${first}, no host: failed at once (${show(none)} at ${none.at})`, none.result?.failed === true && none.at === 0 && none.asked === "");
      const alone = await scenario(kind, first, { U: { reply: { answer: "u" } } }, 30_000, [U]);
      const ok = kind === "names" ? partiesOf(alone, U) : val(alone, "u", U);
      check(`(12) ${kind} first=${first}, only a user's server: asked at once, it decides (${alone.asked}; ${show(alone)})`, alone.asked === "U@0" && alone.at === 10 && ok);
      const down = await scenario(kind, first, { U: { reply: REPLY.transport } }, 30_000, [U]);
      check(`(12) ${kind} first=${first}, only a user's server, down: failed when it replies (${down.asked}; ${show(down)} at ${down.at})`, down.asked === "U@0" && down.result?.failed === true && down.at === 10);
    }
  }
}

// (7) a reply the table does not name; the table's shape; no storage in the closures
{
  const r = await scenario("unprovable", "defaults", { A1: { reply: { weird: 1 } } });
  check(`(7) a reply of no class rejects: ${show(r)}`, !!r.error);
  const CLASSES = ["transport", "timeout", "redirect", "5xx", "busy", "malformed", "proof", "answer"], CELLS = ["answer", "next", "busy", "wrong", "invalid"];
  check("(7) TABLE: three kinds, each with exactly the eight reply classes, each cell a known action",
    Object.keys(TABLE).sort().join() === "names,proven,unprovable" && Object.values(TABLE).every((row) => Object.keys(row).sort().join() === [...CLASSES].sort().join() && Object.values(row).every((c) => CELLS.includes(c))));
  // A submit goes through submitEach and a fixed-host request through netFetch on its one base: askHosts takes neither.
  for (const kind of ["submit", "fixed"]) {
    const k = await scenario(kind, "defaults", { A1: { reply: { answer: "a1" } }, A2: { reply: { answer: "a2" } }, U: { reply: { answer: "u" } } });
    check(`(7) askHosts("${kind}") rejects and asks no host (asked "${k.asked}"; ${show(k)})`, !!k.error && k.asked === "");
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const closure = (entry) => {
    const seen = new Set(), todo = [entry];
    while (todo.length) {
      const f = todo.pop();
      if (seen.has(f)) continue;
      seen.add(f);
      for (const m of readFileSync(f, "utf8").matchAll(/^\s*(?:import|export)\b[^;]*?from\s+"(\.[^"]+)"|^\s*import\s+"(\.[^"]+)"/gm)) {
        const spec = (m[1] ?? m[2]).replace(/\.js$/, ".ts");
        const p = resolve(dirname(f), spec);
        if (p.endsWith(".ts") && existsSync(p)) todo.push(p);
      }
    }
    return [...seen];
  };
  for (const entry of ["hosts.ts", "net.ts"]) {
    const files = closure(join(here, "..", "src", "core", entry));
    check(`(7) ${entry} imports no storage module (${files.length} files in its closure)`, files.length > 1 && !files.some((f) => /core[\\/](storage|keystore|wallet)\.ts$/.test(f)));
  }
}

done("hosts-table");
