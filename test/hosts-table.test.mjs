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
//   (7) a reply of no class the table names rejects; the table's shape (four kinds); askHosts takes no submit or
//       fixed kind; the import closures hold no storage module.
//   (8) names: a slower user's server gets HEDGE_MS past the last default reply, then the parties return without it.
//   (9) a proven read opens the main-host-last window only on the main host's transport, timeout, redirect or 5xx.
//   (10) the note's rule with mixed replies (A6): 900 combinations of classes for A1, A2 and U, three kinds, both orders.
//   (11) replyOfError: each NetError class, a StatusError 5xx or 4xx with and without Retry-After, a SyntaxError, a
//       TimeoutError or AbortError of the vendored client's own timer (no answer), a reader's TypeError (malformed), and
//       a plain error with a numeric status (the vendored client's), a non-numeric one or none.
//   (12) nothing left to ask: no host fails at once for every kind and order; a user's server alone is asked at once.
//   (13) the decision aborts no request (the main host's late answer still ends its window); later(): the other
//       defaults in host order, the requests already made, nothing asked before it is called, stop() aborting one.
//   (14) the default order's preference window (invariant 22): opened only by an unprovable read the user's server
//       decided after every default failed by not working; U then at HEDGE_MS, never at once; any default answer
//       closes it; a proven read opens nothing.
//   (15) the user's order, the user's server's window (A3, invariant 27): after its timeout the defaults go first and
//       it HEDGE_MS after the last of them; its answer ends it; blackholed, it costs HEDGE_MS about once a minute.
//   (17) fix round 1: a request the wallet stopped (later()'s stop) moves no window (the review's E1 and B3); a proven
//       read in the user's order opens U's window only on not-working classes (E2); later() in host order inside the
//       main host's window; the preference window kept per kind; none opened without a default.
//   (18) a request later() makes after the decision moves no window, either way (the second read's two sequences); a
//       late reply the read itself weighed still does.
//   (19) a read that throws synchronously rejects the request at once. (11) also: Retry-After 0.
//   (20) a request the read itself made, stopped by the wallet (the weighed gate's stop of the main host), is no reply.
//   (16) three defaults: the next at HEDGE_MS, or at once when the latest one asked fails: the main host failing
//       before, just after and long after the second was started, the second failing as the latest asked and while
//       the third is pending.
//   (18) header pages: the second default at HEDGE_MS or at once on a non-answer; the main host's window opened only by
//        its transport, timeout, redirect or 5xx (a 429 or a malformed page opens none, and moves no unprovable or
//        proven read); every default busy is busy and the user's server is not asked; with no default answer by
//        U_WAIT_MS the user's server is asked then; the confirm read's E6 (a late answer closes the window).
//   (19) the pages kind in the per-kind conditions: the user's server's window in the user's order opened only by its
//        not-working classes (not its 429, not a default answering first); the default order's preference window (the
//        defaults' failures before or after its answer).
// Mutations (each in a copy, each red): TABLE.unprovable.busy or .malformed as "next" (1, 3, 10); a submit or fixed
// kind admitted again (7); names waiting on every pending host (8); a proven read opening the window on any non-answer
// (9); no U_WAIT timer (3); the defaults asked with U at once for an unprovable read (4); U's busy ending the read (2,
// 10); `first` admitted for names (1); U asked in the hedge chain for an unprovable read (5); the host dropped from a
// decided value (1, 3); `import "./storage.js"` in hosts.ts or net.ts (7); a 4xx read as 5xx, a cap as transport, a plain error's
// status ignored (11);
// no settling when nothing was asked (12); the decision aborting the other requests (13); U asked at the same moment
// as the first default inside the preference window, or no preference window, or U admitted inside it whatever the
// defaults' classes (14); no window for U, or a proven read opening it on any non-answer (15); the next default
// started on any default's failure (16).
// pages left out of the hedged kinds or of the U_WAIT timer (18).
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
  pages: { transport: "next", timeout: "next", redirect: "next", "5xx": "next", busy: "busy", malformed: "wrong", proof: "invalid", answer: "answer" },
};
check("(1) TABLE is the note's table, cell for cell", JSON.stringify(TABLE) === JSON.stringify(NOTE));

// (1) the cell walk
for (const kind of Object.keys(NOTE)) {
  for (const cls of Object.keys(NOTE[kind])) {
    const cell = NOTE[kind][cls];
    const logs = {};
    for (const first of ["defaults", "user"]) {
      const hedgedUser = first === "user" && kind !== "names";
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
  // invariant 19's number, written out: the rows above take their times from the constant
  check(`(3) U_WAIT_MS is 4.5 s (${U_WAIT_MS} ms) and U is asked at 4,500 ms (${r.asked})`, U_WAIT_MS === 4_500 && r.asked.endsWith(" U@4500"));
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
    ["StatusError 429, Retry-After 0 (retry at once)", new StatusError("/x", res(429, "0")), { busy: 0 }],
    ["SyntaxError", new SyntaxError("Unexpected token"), { wrong: "malformed" }],
    ["the vendored client's own timer: a TimeoutError", new DOMException("signal timed out", "TimeoutError"), { noAnswer: "timeout" }],
    ["the vendored client's own timer: an AbortError", new DOMException("This operation was aborted", "AbortError"), { noAnswer: "timeout" }],
    ["a reader's TypeError on a wrong-shaped body", new TypeError("Cannot read properties of undefined"), { wrong: "malformed" }],
    // The vendored CsdClient throws a plain Error carrying the response's numeric status.
    ["Error with status 500", Object.assign(new Error("GET /tip -> HTTP 500"), { status: 500 }), { noAnswer: "5xx" }],
    ["Error with status 503", Object.assign(new Error("GET /tip -> HTTP 503"), { status: 503 }), { noAnswer: "5xx" }],
    ["Error with status 429", Object.assign(new Error("GET /tip -> HTTP 429"), { status: 429 }), { busy: null }],
    ["Error with status 429, retryAfter 30", Object.assign(new Error("GET /tip -> HTTP 429"), { status: 429, retryAfter: 30 }), { busy: 30 }],
    ["Error with status 404", Object.assign(new Error("GET /tx -> HTTP 404"), { status: 404 }), { busy: null }],
    ["Error with status \"503\"", Object.assign(new Error("x"), { status: "503" }), { wrong: "malformed" }],
    ["Error with status 200", Object.assign(new Error("x"), { status: 200 }), { wrong: "malformed" }],
    ["Error without status", new Error("GET /tip -> node error"), { wrong: "malformed" }],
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
  check("(7) TABLE: four kinds, each with exactly the eight reply classes, each cell a known action",
    Object.keys(TABLE).sort().join() === "names,pages,proven,unprovable" && Object.values(TABLE).every((row) => Object.keys(row).sort().join() === [...CLASSES].sort().join() && Object.values(row).every((c) => CELLS.includes(c))));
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

// A scenario whose reads record their signals: `script[name]` as in scenario(); returns the request log, the result,
// which hosts' signals were aborted, and `later` of a decided value.
async function signalled(kind, first, script, hosts = HOSTS, horizon = 30_000) {
  now += BACKUP_FIRST_MS + 1_000;
  const t0 = now, asked = [], aborted = new Set();
  let result;
  askHosts(kind, first, (h, signal) => {
    asked.push(`${nameOf(h)}@${now - t0}`);
    signal.addEventListener("abort", () => aborted.add(nameOf(h)));
    const s = script[nameOf(h)];
    return s ? new Promise((res) => setTimeout(() => res(s.reply), s.after ?? 10)) : new Promise(() => undefined);
  }, hosts).then((r) => { result = r; });
  await runUntil(t0 + horizon);
  return { asked: () => asked.join(" "), result, aborted, t0 };
}
// The next read's request log right after a scenario, without leaving its windows behind.
async function nextRead(kind, first, script, hosts = HOSTS) {
  const t0 = now, asked = [];
  let result;
  askHosts(kind, first, (h) => {
    asked.push(`${nameOf(h)}@${now - t0}`);
    const s = script[nameOf(h)];
    return s ? new Promise((res) => setTimeout(() => res(s.reply), s.after ?? 10)) : new Promise(() => undefined);
  }, hosts).then((r) => { result = r; });
  await runUntil(t0 + 30_000);
  return { asked: asked.join(" "), result };
}

// (13) the decision aborts no request: the main host slow, the second answers first; the main host's late answer still
// ends its window, so the next read asks it first. Only later()'s stop aborts, and only that host's request.
{
  const s = await signalled("unprovable", "defaults", { A1: { reply: { answer: "a1" }, after: 3_000 }, A2: { reply: { answer: "a2" } } });
  check(`(13) a slow main host is not aborted when the second answers first (${s.asked()}; aborted ${[...s.aborted]})`, val(s, "a2", A2) && s.aborted.size === 0);
  const n = await nextRead("unprovable", "defaults", { A1: { reply: { answer: "a1" } }, A2: { reply: { answer: "a2" } } });
  check(`(13) its late answer ended the window: the next read asks it first (${n.asked})`, n.asked === "A1@0" && n.result?.host === A1);
  const blocked = await signalled("unprovable", "defaults", { A2: { reply: { answer: "a2" } } }, HOSTS, 2_000);
  const others = blocked.result.later();
  check(`(13) later(): the other defaults in host order, the main host's request the one already made (${others.map((o) => nameOf(o.host))}, ${blocked.asked()})`, others.length === 1 && others[0].host === A1 && blocked.asked() === "A1@0 A2@1500");
  blocked.result.later();
  check(`(13) later() twice asks no host again (${blocked.asked()})`, blocked.asked() === "A1@0 A2@1500");
  others[0].stop();
  check(`(13) stop aborts that host's request alone (${[...blocked.aborted]})`, blocked.aborted.size === 1 && blocked.aborted.has("A1"));
  const quick = await signalled("unprovable", "defaults", { A1: { reply: { answer: "a1" } }, A2: { reply: { answer: "a2" } } });
  check(`(13) nothing more is asked until later() is called (${quick.asked()})`, quick.asked() === "A1@0");
  quick.result.later();
  check(`(13) later() then asks the other default (${quick.asked()})`, quick.asked() === `A1@0 A2@${now - quick.t0}`);
  const u = await signalled("unprovable", "user", { U: { reply: { answer: "u" } } });
  check(`(13) later() of the user's answer: the defaults, never the user's server (${u.result.later().map((o) => nameOf(o.host))})`, u.result.later().length === 2 && !u.result.later().some((o) => o.host === U));
}

// (14) the default order's preference window (invariant 22): every default not working, the user's server decides; for
// BACKUP_FIRST_MS an unprovable read asks it HEDGE_MS after the start, never at once, and any default answer closes it.
{
  const down = { A1: { reply: REPLY.transport }, A2: { reply: REPLY["5xx"] }, U: { reply: { answer: "u" } } };
  const before = await scenario("unprovable", "defaults", { U: { reply: { answer: "u" } } });
  check(`(14) without the window, blackholed defaults: U at U_WAIT_MS (${before.asked})`, before.asked === `A1@0 A2@${HEDGE_MS} U@${U_WAIT_MS}`);
  const open = await scenario("unprovable", "defaults", down);
  check(`(14) the defaults down, U decides (${open.asked}; ${show(open)})`, val(open, "u", U));
  const soon = await nextRead("unprovable", "defaults", { U: { reply: { answer: "u" } } });
  // The main host failed too, so its own window puts it last among the defaults.
  check(`(14) inside the window, blackholed defaults: U at HEDGE_MS, not at once (${soon.asked})`, soon.asked === `A2@0 A1@${HEDGE_MS} U@${HEDGE_MS}` && soon.result?.host === U);
  await scenario("unprovable", "defaults", down);
  const races = await nextRead("unprovable", "defaults", { A2: { reply: { answer: "a2" }, after: 1_000 }, U: { reply: { answer: "u" } } });
  check(`(14) inside the window a default answering within HEDGE_MS decides, U not asked (${races.asked})`, races.asked === "A2@0" && races.result?.host === A2);
  await scenario("unprovable", "defaults", down);
  const gated = await nextRead("unprovable", "defaults", { A2: { reply: REPLY.busy, after: 100 }, A1: { reply: REPLY.timeout, after: 12_000 }, U: { reply: { answer: "u" } } });
  check(`(14) inside the window U is still asked only while every default reply admits it: a busy default keeps it out (${gated.asked}; ${show(gated)})`, !gated.asked.includes("U") && busyOf(gated, A2));
  await scenario("unprovable", "defaults", down);
  await nextRead("unprovable", "defaults", { A2: { reply: { answer: "a2" }, after: 1_000 } });
  const closed = await nextRead("unprovable", "defaults", { U: { reply: { answer: "u" } } });
  check(`(14) that default answer closed the window: U at U_WAIT_MS again (${closed.asked})`, closed.asked.endsWith(` U@${U_WAIT_MS}`));
  await scenario("unprovable", "defaults", { A1: { reply: REPLY.busy }, A2: { reply: REPLY.transport }, U: { reply: { answer: "u" } } });
  const notN = await nextRead("unprovable", "defaults", { U: { reply: { answer: "u" } } });
  check(`(14) a busy default is no failure: no window (${notN.asked})`, notN.asked.endsWith(` U@${U_WAIT_MS}`));
  await scenario("proven", "defaults", { A1: { reply: REPLY.transport }, A2: { reply: REPLY.transport }, U: { reply: { answer: "u" } } });
  const proven = await nextRead("unprovable", "defaults", { U: { reply: { answer: "u" } } });
  check(`(14) a proven read U answered opens nothing (${proven.asked})`, proven.asked.endsWith(` U@${U_WAIT_MS}`));
  await scenario("unprovable", "defaults", { U: { reply: { answer: "u" } } });   // blackholed: they fail late, at 12 s
  const lateFail = await signalled("unprovable", "defaults", { A1: { reply: REPLY.timeout, after: 12_000 }, A2: { reply: REPLY.timeout, after: 10_500 }, U: { reply: { answer: "u" } } });
  const afterLate = await nextRead("unprovable", "defaults", { U: { reply: { answer: "u" } } });
  check(`(14) defaults timing out after U decided open the window too (${lateFail.asked()}; next ${afterLate.asked})`, val(lateFail, "u", U) && afterLate.asked === `A2@0 A1@${HEDGE_MS} U@${HEDGE_MS}`);
  const lateBusy = await signalled("unprovable", "defaults", { A1: { reply: REPLY.busy, after: 12_000 }, A2: { reply: REPLY.transport, after: 10_500 }, U: { reply: { answer: "u" } } });
  const afterBusy = await nextRead("unprovable", "defaults", { U: { reply: { answer: "u" } } });
  check(`(14) U decided at U_WAIT_MS, then a default replied busy late: that read opens no window (${lateBusy.asked()}; next ${afterBusy.asked})`, val(lateBusy, "u", U) && afterBusy.asked.endsWith(` U@${U_WAIT_MS}`));
  await scenario("unprovable", "defaults", down);
  now += BACKUP_FIRST_MS + 1;
  const ended = await nextRead("unprovable", "defaults", { U: { reply: { answer: "u" } } });
  check(`(14) the window ends after BACKUP_FIRST_MS (${ended.asked})`, ended.asked.endsWith(`U@${U_WAIT_MS}`));
}

// (15) the user's order, the user's server's window (A3, invariant 27): after its timeout on one read, the next asks
// the defaults first and it HEDGE_MS after the last of them; its answer ends the window; blackholed, it costs HEDGE_MS
// on about one read a minute.
{
  const slow = await scenario("unprovable", "user", { U: { reply: REPLY.timeout, after: 12_000 }, A1: { reply: { answer: "a1" } }, A2: { reply: { answer: "a2" } } });
  check(`(15) U slow: the main host decides at HEDGE_MS (${slow.asked}; ${show(slow)})`, val(slow, "a1", A1) && slow.asked === `U@0 A1@${HEDGE_MS}`);
  const after = await nextRead("unprovable", "user", { U: { reply: { answer: "u" } } });
  check(`(15) after U's timeout the defaults go first, U HEDGE_MS after the last default was asked (${after.asked})`, after.asked === `A1@0 A2@${HEDGE_MS} U@${2 * HEDGE_MS}` && after.result?.host === U);
  const backAgain = await nextRead("unprovable", "user", { U: { reply: { answer: "u" } } });
  check(`(15) U's answer ended its window: asked first again (${backAgain.asked})`, backAgain.asked === "U@0");
  await scenario("unprovable", "user", { U: { reply: REPLY.busy }, A1: { reply: { answer: "a1" } } });
  const allFail = await nextRead("unprovable", "user", { A1: { reply: REPLY.busy }, A2: { reply: REPLY.malformed }, U: { reply: { answer: "u" } } });
  check(`(15) inside the window, every default replying without an answer asks U at once, whatever their classes (${allFail.asked})`, allFail.asked === "A1@0 A2@10 U@20" && allFail.result?.host === U);
  await scenario("proven", "user", { U: { reply: REPLY.transport }, A1: { reply: { answer: "a1" } } });
  const prov = await nextRead("proven", "user", { A1: { reply: { answer: "a1" } }, U: { reply: { answer: "u" } } });
  check(`(15) a proven read keeps the window too (${prov.asked})`, prov.asked === "A1@0");
  for (const [cls, opens] of [["busy", false], ["malformed", false], ["proof", false], ["transport", true], ["5xx", true]]) {
    await scenario("proven", "user", { U: { reply: REPLY[cls] }, A1: { reply: { answer: "a1" } } });
    const n = await nextRead("proven", "user", { A1: { reply: { answer: "a1" } }, U: { reply: { answer: "u" } } });
    check(`(15) a proven read U answers ${cls}: ${opens ? "its window opens" : "no window"} (${n.asked})`, opens ? n.asked === "A1@0" : n.asked === "U@0");
  }
  const names = await nextRead("names", "user", { A1: { reply: { answer: "a1" } }, A2: { reply: { answer: "a2" } }, U: { reply: { answer: "u" } } });
  check(`(15) names unchanged by it, U's window open (${names.asked})`, names.asked === "A1@0 A2@0 U@0");
  // Blackholed U, defaults healthy, one read every 5 s for 3 minutes: the reads that wait HEDGE_MS.
  now += BACKUP_FIRST_MS + 1_000;
  let waited = 0;
  for (let i = 0; i < 36; i++) {
    const t0 = now;
    let at;
    askHosts("unprovable", "user", (h) => (h === U ? new Promise((res) => setTimeout(() => res(REPLY.timeout), 12_000)) : new Promise((res) => setTimeout(() => res({ answer: nameOf(h) }), 10))), HOSTS).then(() => { at = now - t0; });
    await runUntil(t0 + 5_000);
    if (at >= HEDGE_MS) waited++;
  }
  check(`(15) a blackholed U costs HEDGE_MS on about one read a minute (${waited} of 36 reads in 180 s)`, waited >= 2 && waited <= 4);
}

// (16) three defaults (A1, A2, B): the next default at HEDGE_MS, or at once when the latest one asked replies without
// an answer (section 2's ordering rule). The main host failing before the second was started, just after, and long
// after; the second failing as the latest asked, and while the third is pending.
{
  const B = { origin: "https://b.test", zone: "b.test", machine: "m2", role: "default", clearsMarks: false };
  const THREE = [A1, A2, B, U];
  const name3 = (h) => (h === B ? "B" : nameOf(h));
  async function three(script) {
    now += BACKUP_FIRST_MS + 1_000;
    const t0 = now, asked = [];
    let result;
    askHosts("unprovable", "defaults", (h) => {
      asked.push(`${name3(h)}@${now - t0}`);
      const s = script[name3(h)];
      return s ? new Promise((res) => setTimeout(() => res(s.reply), s.after)) : new Promise(() => undefined);
    }, THREE).then((r) => { result = r; });
    await runUntil(t0 + 30_000);
    return { asked: asked.join(" "), host: result?.host && name3(result.host) };
  }
  const ans = { answer: "b" };
  const rows = [
    ["the main host fails before the second was started: the second at once", { A1: { reply: REPLY.transport, after: 100 }, B: { reply: ans, after: 10 } }, "A1@0 A2@100 B@1600"],
    ["the main host fails just after the second was started: the third still at the second's HEDGE_MS", { A1: { reply: REPLY.transport, after: 1_600 }, B: { reply: ans, after: 10 } }, "A1@0 A2@1500 B@3000"],
    ["the main host fails long after: the third was asked at its HEDGE_MS", { A1: { reply: REPLY.transport, after: 5_000 }, B: { reply: ans, after: 10 } }, "A1@0 A2@1500 B@3000"],
    ["the second, the latest asked, fails: the third at once", { A2: { reply: REPLY.transport, after: 100 }, B: { reply: ans, after: 10 } }, "A1@0 A2@1500 B@1600"],
    ["the second fails while the third is pending: nothing more to ask", { A2: { reply: REPLY.transport, after: 1_600 }, B: { reply: ans, after: 500 } }, "A1@0 A2@1500 B@3000"],
  ];
  for (const [label, script, want] of rows) {
    const r = await three(script);
    check(`(16) ${label} (${r.asked}; decided by ${r.host})`, r.asked === want && r.host === "B");
  }
}

// (17) fix round 1: a request the wallet stopped is no reply; the user's window from a proven read; later()'s order
// inside the main host's window; the preference window per kind; no preference window without a default.
{
  const delay = (reply, ms) => new Promise((res) => setTimeout(() => res(reply), ms));
  // a read that, stopped, resolves as firstAnswer's wrapper does: the abort read as a malformed body
  const stoppable = (reply, ms, signal) => new Promise((res) => { signal.addEventListener("abort", () => res(REPLY.malformed), { once: true }); setTimeout(() => res(reply), ms); });
  // the review's E1: U first short, later() asks the defaults, the weighed gate stops the main host
  now += BACKUP_FIRST_MS + 1_000;
  let t0 = now, res;
  askHosts("unprovable", "user", (h, signal) => (h === U ? delay({ answer: "u" }, 10) : h === A1 ? stoppable({ answer: "a1" }, 50, signal) : delay({ answer: "a2" }, 20)), HOSTS).then((r) => { res = r; });
  await runUntil(t0 + 15);
  const others = res.later();
  await runUntil(now + 15);
  others.find((o) => o.host === A1).stop();
  await runUntil(now + 100);
  const e1 = await nextRead("unprovable", "defaults", { A1: { reply: { answer: "a1" } }, A2: { reply: { answer: "a2" } } });
  check(`(17) E1: the main host stopped through later() opens no window: the next read asks it first (${e1.asked})`, e1.asked === "A1@0");
  // the review's B3, two defaults: the window open with 10 s left; the second answers, later() asks the main host,
  // which is stopped; the window still ends at its time
  now += BACKUP_FIRST_MS + 1_000;
  await nextRead("unprovable", "defaults", { A1: { reply: REPLY.transport }, A2: { reply: { answer: "a2" } } });
  now += 20_000;   // nextRead ran 30 s: the window has 10 s left
  t0 = now; res = undefined;
  askHosts("unprovable", "defaults", (h, signal) => (h === A2 ? delay({ answer: "a2" }, 10) : stoppable({ answer: "a1" }, 5_000, signal)), HOSTS).then((r) => { res = r; });
  await runUntil(t0 + 20);
  const o2 = res.later();
  await runUntil(now + 1_490);
  o2[0].stop();
  await runUntil(now + 100);
  now += 10_000;
  const b3 = await nextRead("unprovable", "defaults", { A1: { reply: { answer: "a1" } }, A2: { reply: { answer: "a2" } } });
  check(`(17) B3: a stopped main host does not extend its window: past its 60 s the next read asks it first (${b3.asked})`, b3.asked === "A1@0");
  // the review's E2: a proven read in the user's order, the main host answering at 1,510 ms, U replying at 1,600 ms
  for (const cls of ["proof", "busy", "malformed"]) {
    now += BACKUP_FIRST_MS + 1_000;
    t0 = now;
    askHosts("proven", "user", (h) => (h === U ? delay(REPLY[cls], 1_600) : h === A1 ? delay({ answer: "a1" }, 10) : new Promise(() => undefined)), HOSTS);
    await runUntil(t0 + 5_000);
    const n = await nextRead("unprovable", "user", { U: { reply: { answer: "u" } }, A1: { reply: { answer: "a1" } } });
    check(`(17) E2: a proven read, U replying ${cls} after the main host answered: no window for U (${n.asked})`, n.asked === "U@0");
  }
  // later() in host order while the main host's window is open (three defaults)
  const B3H = { origin: "https://b.test", zone: "b.test", machine: "m2", role: "default", clearsMarks: false };
  const THREE = [A1, A2, B3H, U];
  now += BACKUP_FIRST_MS + 1_000;
  t0 = now;
  askHosts("unprovable", "defaults", (h) => (h === A1 ? delay(REPLY.transport, 10) : delay({ answer: "x" }, 10)), THREE);
  await runUntil(t0 + 100);
  t0 = now; res = undefined;
  askHosts("unprovable", "defaults", (h) => (h === A2 ? delay({ answer: "a2" }, 10) : new Promise(() => undefined)), THREE).then((r) => { res = r; });
  await runUntil(t0 + 100);
  const order = res.later().map((o) => (o.host === A1 ? "A1" : o.host === B3H ? "B" : "?")).join(",");
  check(`(17) inside the main host's window, later() gives the other defaults in host order (${order})`, order === "A1,B");
  // the preference window per kind: a proven read a default answers leaves the unprovable window open
  now += BACKUP_FIRST_MS + 1_000;
  await nextRead("unprovable", "defaults", { A1: { reply: REPLY.transport }, A2: { reply: REPLY.transport }, U: { reply: { answer: "u" } } });
  await nextRead("proven", "defaults", { A1: { reply: { answer: "a1" } } });
  const perKind = await nextRead("unprovable", "defaults", { U: { reply: { answer: "u" } } });
  check(`(17) per kind: a proven default answer leaves the unprovable read's window open (${perKind.asked})`, perKind.asked.endsWith(` U@${HEDGE_MS}`));
  // no default: U deciding opens no preference window
  now += BACKUP_FIRST_MS + 1_000;
  await nextRead("unprovable", "defaults", { U: { reply: { answer: "u" } } }, [U]);
  const noDefault = await nextRead("unprovable", "defaults", { U: { reply: { answer: "u" } } });
  check(`(17) a read with no default opens no preference window (${noDefault.asked})`, noDefault.asked.endsWith(` U@${U_WAIT_MS}`));
}
// (18) header pages in the default order: hedged like a proven read; the main host goes last for BACKUP_FIRST_MS only
// after its transport, timeout, redirect or 5xx (a 429 is a working host that refused this client).
{
  const quiet = await scenario("pages", "defaults", { A2: { reply: { answer: "a2" } } });
  check(`(18) pages: the main host silent, the second default at HEDGE_MS decides (${quiet.asked}; ${show(quiet)})`, quiet.asked === `A1@0 A2@${HEDGE_MS}` && val(quiet, "a2", A2));
  const both = await scenario("pages", "defaults", { A1: { reply: { answer: "a1" } }, A2: { reply: { answer: "a2" } } });
  check(`(18) pages, both healthy: the main host alone (${both.asked}; ${show(both)})`, both.asked === "A1@0" && val(both, "a1", A1));
  // Two pages in a row inside the window: the first fails on the main host's transport, the second asks it last.
  now += BACKUP_FIRST_MS + 1_000;
  const order = [];
  const read = (script) => (h) => { order.push(`${nameOf(h)}@${now - t0}`); const s = script[nameOf(h)]; return new Promise((res) => setTimeout(() => res(s), 10)); };
  const t0 = now;
  let first, second;
  askHosts("pages", "defaults", read({ A1: REPLY.transport, A2: { answer: "a2" } }), [A1, A2]).then((r) => { first = r; });
  await runUntil(now + 100);
  askHosts("pages", "defaults", read({ A1: { answer: "a1" }, A2: { answer: "a2" } }), [A1, A2]).then((r) => { second = r; });
  await runUntil(now + 100);
  check(`(18) pages: after the main host's transport failure the next page asks the second default first (${order.join(" ")})`, order.join(" ") === "A1@0 A2@10 A2@100" && first?.host === A2 && second?.host === A2);
  now += BACKUP_FIRST_MS + 1_000;
  order.length = 0;
  const t1 = now;
  const read1 = (script) => (h) => { order.push(`${nameOf(h)}@${now - t1}`); return new Promise((res) => setTimeout(() => res(script[nameOf(h)]), 10)); };
  askHosts("pages", "defaults", read1({ A1: REPLY.busy, A2: { answer: "a2" } }), [A1, A2]).then((r) => { first = r; });
  await runUntil(now + 100);
  askHosts("pages", "defaults", read1({ A1: { answer: "a1" }, A2: { answer: "a2" } }), [A1, A2]).then((r) => { second = r; });
  await runUntil(now + 100);
  check(`(18) pages: a 429 from the main host moves on at once and opens no window: the next page asks it first again, as a proven read does (${order.join(" ")})`, order.join(" ") === "A1@0 A2@10 A1@100" && first?.host === A2 && second?.host === A1);
  // A silent main host: the second default answers at the hedge; the main host's timeout after the decision opens the
  // window (a reply after the decision moves the windows), so the next page asks the second default first.
  now += BACKUP_FIRST_MS + 1_000;
  order.length = 0;
  const t2 = now;
  const read2 = (script) => (h) => { order.push(`${nameOf(h)}@${now - t2}`); const s = script[nameOf(h)]; return s ? new Promise((res) => setTimeout(() => res(s), 10)) : new Promise(() => undefined); };
  const slowA1 = (h) => (h === A1 ? (order.push(`A1@${now - t2}`), new Promise((res) => setTimeout(() => res(REPLY.timeout), 1_800))) : read2({ A2: { answer: "a2" } })(h));
  askHosts("pages", "defaults", slowA1, [A1, A2]).then((r) => { first = r; });
  await runUntil(now + 2_000);
  askHosts("pages", "defaults", read2({ A1: { answer: "a1" }, A2: { answer: "a2" } }), [A1, A2]).then((r) => { second = r; });
  await runUntil(now + 100);
  check(`(18) pages: the main host timing out after the second default answered at the hedge; the next page asks the second default first (${order.join(" ")})`, order.join(" ") === `A1@0 A2@${HEDGE_MS} A2@2000` && first?.host === A2 && second?.host === A2);
  // Both defaults busy: a 429 opens no window.
  now += BACKUP_FIRST_MS + 1_000;
  order.length = 0;
  const t3 = now;
  const read3 = (script) => (h) => { order.push(`${nameOf(h)}@${now - t3}`); return new Promise((res) => setTimeout(() => res(script[nameOf(h)]), 10)); };
  askHosts("pages", "defaults", read3({ A1: REPLY.busy, A2: REPLY.busy }), [A1, A2]).then((r) => { first = r; });
  await runUntil(now + 100);
  askHosts("pages", "defaults", read3({ A1: { answer: "a1" }, A2: { answer: "a2" } }), [A1, A2]).then((r) => { second = r; });
  await runUntil(now + 100);
  check(`(18) pages: both defaults busy, the next page asks the main host first (${order.join(" ")})`, order.join(" ") === "A1@0 A2@10 A1@100" && Array.isArray(first?.busy) && second?.host === A1);
  // A malformed page from the main host opens no window either (CF3b: a page cannot move the wallet's other reads).
  now += BACKUP_FIRST_MS + 1_000;
  order.length = 0;
  const t4 = now;
  const read4 = (script) => (h) => { order.push(`${nameOf(h)}@${now - t4}`); return new Promise((res) => setTimeout(() => res(script[nameOf(h)]), 10)); };
  askHosts("pages", "defaults", read4({ A1: REPLY.malformed, A2: { answer: "a2" } }), [A1, A2]).then((r) => { first = r; });
  await runUntil(now + 100);
  askHosts("unprovable", "defaults", read4({ A1: { answer: "a1" }, A2: { answer: "a2" } }), [A1, A2]).then((r) => { second = r; });
  await runUntil(now + 100);
  check(`(18) pages: a malformed page from the main host, then an unprovable read (the tip) asks the main host first (${order.join(" ")})`, order.join(" ") === "A1@0 A2@10 A1@100" && second?.host === A1);
  now += BACKUP_FIRST_MS + 1_000;
  order.length = 0;
  const t5 = now;
  const read5 = (script) => (h) => { order.push(`${nameOf(h)}@${now - t5}`); return new Promise((res) => setTimeout(() => res(script[nameOf(h)]), 10)); };
  askHosts("pages", "defaults", read5({ A1: REPLY.busy, A2: { answer: "a2" } }), [A1, A2]).then((r) => { first = r; });
  await runUntil(now + 100);
  askHosts("proven", "defaults", read5({ A1: { answer: "a1" }, A2: { answer: "a2" } }), [A1, A2]).then((r) => { second = r; });
  await runUntil(now + 100);
  check(`(18) pages: one 429 on a page, then a proven read (a block) asks the main host first (${order.join(" ")})`, order.join(" ") === "A1@0 A2@10 A1@100" && second?.host === A1);
  // The confirm read's E6: the window open, the second default answers a page 100 ms after the main host was asked;
  // the main host's request is not ended by the decision, its late answer closes the window, so a page 15 s later (66.6
  // s after the window opened) asks the main host first.
  now += BACKUP_FIRST_MS + 1_000;
  askHosts("pages", "defaults", async (h) => (h === A1 ? REPLY.transport : { answer: "a2" }), [A1, A2]);
  await runUntil(now + 100);
  const tOpen = now - 100;
  now += 50_000;
  order.length = 0;
  const t6 = now;
  askHosts("pages", "defaults", (h) => { order.push(`${nameOf(h)}@${now - t6}`); return new Promise((res) => setTimeout(() => res(h === A2 ? { answer: "a2" } : { answer: "a1" }), h === A2 ? 1_600 : 5_000)); }, [A1, A2]);
  await runUntil(now + 6_000);
  now = tOpen + 66_600;
  askHosts("pages", "defaults", (h) => { order.push(`${nameOf(h)}@${now - t6}`); return Promise.resolve({ answer: "x" }); }, [A1, A2]);
  await runUntil(now + 10);
  check(`(18) pages, the confirm's E6: the main host's late answer after the decision closes its window; the page at 66.6 s asks it first (${order.join(" ")})`, order.join(" ") === `A2@0 A1@${HEDGE_MS} A1@${tOpen + 66_600 - t6}`);
  const busy = await scenario("pages", "defaults", { A1: { reply: REPLY.busy }, A2: { reply: REPLY.busy }, U: { reply: { answer: "u" } } });
  check(`(18) pages: every default busy is busy, the user's server not asked (${busy.asked}; ${show(busy)})`, busy.asked === "A1@0 A2@10" && busyOf(busy, A1, A2));
  const dark = await scenario("pages", "defaults", { U: { reply: { answer: "u" } } });
  check(`(18) pages: no default answered within U_WAIT_MS, the user's server is asked then (${dark.asked}; ${show(dark)})`, dark.asked === `A1@0 A2@${HEDGE_MS} U@${U_WAIT_MS}` && val(dark, "u", U));
  const slowBusy = await scenario("pages", "defaults", { A1: { reply: REPLY.busy, after: 100 }, U: { reply: { answer: "u" } } });
  check(`(18) pages: a default's 429 before U_WAIT_MS keeps the user's server out (${slowBusy.asked}; ${show(slowBusy)})`, !slowBusy.asked.includes("U@") && slowBusy.result === undefined);
}
// (19) the pages kind in askHosts's per-kind conditions, as for an unprovable read: the user's server's window in the
// user's order (opened by its 429, and by a default answering a page first while it was asked first), and the default
// order's preference window (the user's server decided a page every default failed by not working: the next page asks
// it at HEDGE_MS, whether the defaults' failures came before or after its answer). Two pages in a row each.
{
  // Two requests `gap` ms apart, from a clean slate; `sN[name]` is { reply, after } or absent (silent).
  const pair = async (first, s1, s2, gap = 2_000) => {
    now += BACKUP_FIRST_MS + 1_000;
    const t0 = now, order = [];
    const read = (sc) => (h) => { order.push(`${nameOf(h)}@${now - t0}`); const x = sc[nameOf(h)]; return x ? new Promise((res) => setTimeout(() => res(x.reply), x.after ?? 10)) : new Promise(() => undefined); };
    let r1, r2;
    askHosts("pages", first, read(s1), HOSTS).then((r) => { r1 = r; });
    await runUntil(t0 + gap);
    askHosts("pages", first, read(s2), HOSTS).then((r) => { r2 = r; });
    await runUntil(t0 + gap + 10_000);
    return { order: order.join(" "), r1, r2 };
  };
  const ok = { reply: { answer: "a" } };
  const u429 = await pair("user", { U: { reply: REPLY.busy }, A1: ok }, { U: ok, A1: ok });
  check(`(19) pages, the user's order: the user's server's 429 opens no window, the next page asks it first (${u429.order})`, u429.order === "U@0 A1@10 U@2000" && u429.r2?.host === U);
  const uDown = await pair("user", { U: { reply: REPLY.transport }, A1: ok }, { U: ok, A1: ok });
  check(`(19) pages, the user's order: the user's server's transport failure puts it after the defaults for the next page (${uDown.order})`, uDown.order === "U@0 A1@10 A1@2000" && uDown.r2?.host === A1);
  const beaten = await pair("user", { A1: ok }, { U: ok, A1: ok });
  check(`(19) pages, the user's order: a default answering first while the user's server was asked first opens no window (${beaten.order})`, beaten.order === `U@0 A1@${HEDGE_MS} U@2000` && beaten.r2?.host === U);
  const soon = await pair("defaults", { A1: { reply: REPLY.transport }, A2: { reply: REPLY.transport }, U: ok }, { U: ok });
  check(`(19) pages, the default order: the user's server decided a page every default failed by transport; the next page asks it at HEDGE_MS (${soon.order})`, soon.order === `A1@0 A2@10 U@20 A2@2000 A1@${2000 + HEDGE_MS} U@${2000 + HEDGE_MS}` && soon.r2?.host === U);
  const late = await pair("defaults", { A1: { reply: REPLY.transport, after: 5_000 }, A2: { reply: REPLY.transport, after: 4_000 }, U: ok }, { U: ok }, 6_000);
  check(`(19) pages, the default order: the defaults' failures after the user's server's answer open the same window (${late.order})`, late.order === `A1@0 A2@${HEDGE_MS} U@${U_WAIT_MS} A2@6000 A1@${6000 + HEDGE_MS} U@${6000 + HEDGE_MS}` && late.r2?.host === U);
}

// (18) a request later() makes after the read was decided is no reply of the read: it moves no window, either way. The
// second read review's two sequences with today's two hosts (the proposal read's others(), a send's second selection):
// (a) the main host fails, its window opens; a read 1 s later is decided by the second host, and later() then asks the
//     main host, which answers: the window stays open, so a read 5 s after that still asks the second host first;
// (b) the window opens as in (a); a read 50 s later is decided by the second host, later() asks the main host, which
//     fails: the window is not opened again, so a read 20 s after that (past the first window's end) asks the main
//     host first.
// Each step is one read on the virtual clock, run for `ms`; `thenLater` calls later() and waits for its replies.
{
  const two = [A1, A2];
  const step = async (script, ms, thenLater = false) => {
    const t0 = now, asked = [];
    let result;
    askHosts("unprovable", "defaults", (h) => {
      asked.push(`${nameOf(h)}@${now - t0}`);
      const s = script[nameOf(h)];
      return s ? new Promise((res) => setTimeout(() => res(s.reply), s.after ?? 10)) : new Promise(() => undefined);
    }, two).then((r) => { result = r; });
    await runUntil(t0 + 100);
    if (thenLater && result && "later" in result) { for (const l of result.later()) l.reply.then(() => undefined, () => undefined); }
    await runUntil(t0 + ms);
    return asked.join(" ");
  };
  now += BACKUP_FIRST_MS + 1_000;
  await step({ A1: { reply: REPLY["5xx"] }, A2: { reply: { answer: "a2" } } }, 1_000);
  const decided = await step({ A1: { reply: { answer: "a1" } }, A2: { reply: { answer: "a2" } } }, 5_000, true);
  const a = await step({ A1: { reply: { answer: "a1" } }, A2: { reply: { answer: "a2" } } }, 100);
  check(`(18a) the main host's answer to later() after the decision leaves its window open: the next read asks the second host first (${decided} | ${a})`, decided.startsWith("A2@0") && decided.includes("A1@") && a.startsWith("A2@0"));
  now += BACKUP_FIRST_MS + 1_000;
  await step({ A1: { reply: REPLY["5xx"] }, A2: { reply: { answer: "a2" } } }, 50_000);
  const decidedB = await step({ A1: { reply: REPLY["5xx"] }, A2: { reply: { answer: "a2" } } }, 20_000, true);
  const b = await step({ A1: { reply: { answer: "a1" } }, A2: { reply: { answer: "a2" } } }, 100);
  check(`(18b) the main host's failure to later() after the decision opens no window: a read past the first window asks the main host first (${decidedB} | ${b})`, decidedB.startsWith("A2@0") && decidedB.includes("A1@") && b.startsWith("A1@0"));
  // paired: a reply the read itself weighed still moves the window, one after the decision included (A3)
  now += BACKUP_FIRST_MS + 1_000;
  await step({ A1: { reply: { answer: "a1" }, after: 2_000 }, A2: { reply: { answer: "a2" } } }, 3_000);
  const c = await step({ A1: { reply: { answer: "a1" } }, A2: { reply: { answer: "a2" } } }, 100);
  check(`(18) paired: the main host's late answer to a read it was asked in still ends its window: the next read asks it first (${c})`, c.startsWith("A1@0"));
}

// (19) the reader's note 8 on pull request 1 (U_WAIT_MS's 4.5 s is section 3's): a read that throws before it returns a
// promise rejects the request with that error at once, it does not stall it
{
  now += BACKUP_FIRST_MS + 1_000;
  // the second default is asked from the hedge timer, where a throw would escape the request instead of ending it
  const thrown = new Error("the read threw before its first await");
  let error, at, escaped;
  const t0 = now;
  askHosts("unprovable", "defaults", (h) => { if (h === A2) throw thrown; return new Promise(() => undefined); }, HOSTS).then(() => undefined, (e) => { error = e; at = now - t0; });
  try { await runUntil(t0 + 30_000); } catch (e) { escaped = e; }
  check(`(19) a read that throws synchronously, asked from the hedge timer, rejects the request with its error then (${error?.message} at ${at} ms${escaped ? `; escaped: ${escaped.message}` : ""})`, error === thrown && at === HEDGE_MS && !escaped);
}

// (20) a request the read itself made and the wallet then stopped is no reply either: the main host asked first and
// slow, the second answering at the hedge decides (and opens the main host's window, A3), the weighed gate stops the
// main host at 3.1 s, and its reply at 3.2 s, a failure, opens nothing; so a read at 61.7 s, past the window the second
// host's answer opened and short of one the failure would have opened, asks the main host first (the first half's
// second read, sequence (c)).
{
  now += BACKUP_FIRST_MS + 1_000;
  const t0 = now, two = [A1, A2];
  let result;
  askHosts("unprovable", "defaults", (h) => new Promise((res) => setTimeout(() => res(h === A1 ? REPLY["5xx"] : { answer: "a2" }), h === A1 ? 3_200 : 100)), two).then((r) => { result = r; });
  await runUntil(t0 + 3_100);
  const main = result && "later" in result ? result.later().find((l) => l.host === A1) : undefined;
  main?.stop();
  await runUntil(t0 + 61_700);
  const asked = [];
  askHosts("unprovable", "defaults", (h) => { asked.push(nameOf(h)); return Promise.resolve({ answer: "x" }); }, two);
  await runUntil(now + 100);
  check(`(20) the read's own request to the main host, stopped by the wallet, opens no window: at 61.7 s the main host is asked first (decided by ${result ? nameOf(result.host) : "?"}; stopped ${main ? "A1" : "none"}; next ${asked.join(" ")})`, result?.host === A2 && main !== undefined && asked[0] === "A1");
}

done("hosts-table");
