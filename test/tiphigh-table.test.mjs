// The main host's high as a table (src/core/tiphigh.ts tipHighTransition, tipHighClass, beforeOf): every combination of
// the inputs' classes, with the rules checked as properties over the whole table.
//   stored: unreadable, none, malformed, another origin, at the tip, above it (the tip under the high), below it (a
//   raise); for the last three, its own dip start absent, young, exactly at the limit, past it, malformed, 0,
//   negative, fractional, unsafe, an own `below: undefined`, in the future or just short of the limit ahead; also a
//   number and a string as the whole stored value.
//   outside start: none, young, past the limit, malformed, in the future, for another high, for another origin, for a
//   high at the tip or under it.
//   pass: read statuses, skipped them for a dip under the stored high, skipped them under another high, skipped them for
//   an unreadable high. write: lands, fails.
//   origin: the main host's now, or changed during the pass.
// Properties: (i) a pass that read no statuses is allowed nothing but the dip's start; (ii) a pass whose tip is under the
// high (not past the limit) moves no height, runs no notice or gone step and settles on no "mined"; (iii) the high
// rises only by a write that lands before any height; (iv) it falls only by an expired dip in a pass that read statuses
// and heals in it; (v) a dip start is written only by a pass decided as a dip before the network; (vi) from every state,
// with writes landing or refused for good, the status reads resume within the limit plus one pass; (vii) a pass made
// with an origin that is no longer the main host's writes nothing to the key; the outside start is never dropped on a
// write that did not land; no write leaves the stored value as it was; an outside start of another high or origin is
// never this dip's start.
// Run: npx tsx test/tiphigh-table.test.mjs   (pure, offline)
import { tipHighTransition, tipHighClass, tipHighOf, beforeOf, TIP_DIP_LIMIT_MS as L } from "../src/core/tiphigh.ts";
import { checker } from "./helpers/check.mjs";

const { check, done } = checker("=== the main host's high: the transition as a table ===");
const ORIGIN = "https://cairn-substrate.com/api/rpc", OTHER = "http://127.0.0.1:7998";
const T = 6_000, N = 1_800_000_000_000;

const OWN_UNDEFINED = Symbol("below: undefined");
const belowKinds = { absent: undefined, young: N - L / 2, now: N, atLimit: N - L, expired: N - L - 1, malformed: "x", zero: 0, negative: -5, fraction: N - L / 2 + 0.5, unsafe: 2 ** 60, ownUndefined: OWN_UNDEFINED, future: N + 1_000, futureNearLimit: N + L - 1_000 };
const notAStart = ["malformed", "zero", "negative", "fraction", "unsafe", "ownUndefined", "future", "futureNearLimit"];
const storedKinds = { unreadable: { ok: false }, none: { ok: true, value: null }, number: { ok: true, value: 6_003 }, string: { ok: true, value: "6003" }, malformed: { ok: true, value: { h: "x", origin: ORIGIN } }, other: { ok: true, value: { h: 7_000, origin: OTHER } } };
for (const [rel, h] of [["at", T], ["above", T + 3], ["below", T - 3]]) {
  for (const [bk, b] of Object.entries(belowKinds)) storedKinds[`${rel}/${bk}`] = { ok: true, value: b === undefined ? { h, origin: ORIGIN } : { h, origin: ORIGIN, below: b === OWN_UNDEFINED ? undefined : b } };
}
const outsideKinds = { none: null, young: { origin: ORIGIN, h: T + 3, below: N - L / 2 }, expired: { origin: ORIGIN, h: T + 3, below: N - L - 1 }, malformed: { origin: ORIGIN, h: T + 3, below: -5 }, future: { origin: ORIGIN, h: T + 3, below: N + 1_000 }, otherHigh: { origin: ORIGIN, h: T + 9, below: N - L - 1 }, otherOrigin: { origin: OTHER, h: T + 3, below: N - L - 1 }, atTip: { origin: ORIGIN, h: T, below: N - L / 2 }, underTip: { origin: ORIGIN, h: T - 3, below: N - L / 2 } };
// what the pass did before the network: read; skipped for a dip under the stored high (or T + 3 with none); skipped for
// a dip under another high (the high moved before the commit); skipped for an unreadable high
const passKinds = (high) => ({ read: { kind: "read" }, skipDip: { kind: "skipDip", h: high?.h ?? T + 3 }, skipDipOtherHigh: { kind: "skipDip", h: T + 99 }, skipUnread: { kind: "skipUnread" } });
const isTime = (b, now) => Number.isSafeInteger(b) && b > 0 && b <= now;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

let cases = 0;
const bad = { i: [], ii: [], iii: [], iv: [], v: [], vii: [], keep: [], eq: [], idle: [], scope: [], limit: [], notStart: [], unread: [], earlier: [], otherHigh: [] };
let passCount = 0;
for (const [sk, stored] of Object.entries(storedKinds)) for (const [ok, outside] of Object.entries(outsideKinds)) for (const [pk, before] of Object.entries(passKinds(stored.ok ? tipHighOf(stored.value, ORIGIN) : null))) for (const originNow of [ORIGIN, OTHER]) {
  passCount = Object.keys(passKinds(null)).length;
  const x = { stored, outside, tip: T, now: N, passOrigin: ORIGIN, originNow, before };
  const tr = tipHighTransition(x);
  const high = stored.ok ? tipHighOf(stored.value, ORIGIN) : null;
  // both a stored and an outside start valid: the earlier one is the dip's start
  const c = tipHighClass(stored, outside, T, N, ORIGIN);
  if (high && T < high.h && isTime(high.below, N) && outside && outside.origin === ORIGIN && outside.h === high.h && isTime(outside.below, N) && c.start !== Math.min(high.below, outside.below)) bad.earlier.push(`${sk} | outside ${ok}`);
  const cls = tipHighClass(stored, outside, T, N, ORIGIN).cls;
  // an outside start of another high or another origin is never this dip's start
  const own = tipHighClass(stored, null, T, N, ORIGIN);
  if ((ok === "otherHigh" || ok === "otherOrigin") && !same(tipHighClass(stored, outside, T, N, ORIGIN), own)) bad.scope.push(`${sk} | outside ${ok}`);
  // a start exactly at the limit is still a dip; a start that is not a time counts as none
  // (when no earlier outside start of the same high governs the dip)
  const earlierOutside = outside && outside.origin === ORIGIN && outside.h === T + 3 && isTime(outside.below, N) && outside.below < N - L;
  if (sk === "above/atLimit" && !earlierOutside && cls !== "dip") bad.limit.push(`${sk} | outside ${ok}`);
  const bk = sk.split("/")[1];
  if (notAStart.includes(bk)) {
    const bare = { ok: true, value: { h: stored.value.h, origin: ORIGIN } };
    const key = (c) => ({ cls: c.cls, start: c.start, from: c.from });
    if (!same(key(tipHighClass(stored, outside, T, N, ORIGIN)), key(tipHighClass(bare, outside, T, N, ORIGIN)))) bad.notStart.push(`${sk} | outside ${ok}`);
  }
  for (const landed of [true, false]) {
    cases++;
    const out = !tr.write || landed ? tr.ifLanded : tr.ifFailed;
    const name = `${sk} | outside ${ok} | ${pk} | ${originNow === ORIGIN ? "same origin" : "origin changed"} | write ${landed ? "lands" : "fails"}`;
    if (before.kind !== "read" && (out.heights || out.notices || out.settleMined || (tr.write && !(high && tr.write.h === high.h && "below" in tr.write)) || (before.kind === "skipUnread" && (tr.write || !same(out.start, outside))))) bad.i.push(name);
    if (before.kind === "skipDip" && (!high || before.h !== high.h) && (tr.write || !same(out.start, outside))) bad.otherHigh.push(name);
    if (high && T < high.h && cls !== "expired" && (out.heights || out.notices || out.settleMined)) bad.ii.push(name);
    if (tr.write && (!high || tr.write.h > high.h) && (tr.ifFailed.heights || tr.ifFailed.notices)) bad.iii.push(name);
    if (tr.write && high && tr.write.h < high.h && !(before.kind === "read" && cls === "expired" && tr.ifLanded.heights && tr.ifFailed.heights)) bad.iv.push(name);
    if (tr.write && "below" in tr.write && before.kind !== "skipDip") bad.v.push(name);
    if (originNow !== ORIGIN && (tr.write || !same(out.start, outside) || out.heights)) bad.vii.push(name);
    if (tr.write && outside && tr.ifFailed.start === null) bad.keep.push(name);
    if (out.heights !== out.notices) bad.eq.push(name);
    if (!stored.ok && (out.heights || out.notices || tr.write)) bad.unread.push(name);
    if (tr.write && stored.ok && same(tr.write, stored.value)) bad.idle.push(name);
  }
}
const show = (l) => (l.length ? `; first: ${l[0]}` : "");
check(`the table: ${cases} cases (${Object.keys(storedKinds).length} stored x ${Object.keys(outsideKinds).length} outside x ${passCount} passes x 2 origins x 2 write outcomes)`, cases === Object.keys(storedKinds).length * Object.keys(outsideKinds).length * passCount * 2 * 2);
check(`(i) a pass that read no statuses is allowed nothing but the dip's start (${bad.i.length} violations${show(bad.i)})`, bad.i.length === 0);
check(`(ii) a pass whose tip is under the high, not expired, moves no height, runs no notice and settles on no "mined" (${bad.ii.length}${show(bad.ii)})`, bad.ii.length === 0);
check(`(iii) the high rises only by a write that lands before any height (${bad.iii.length}${show(bad.iii)})`, bad.iii.length === 0);
check(`(iv) the high falls only by an expired dip in a pass that read statuses and heals in it (${bad.iv.length}${show(bad.iv)})`, bad.iv.length === 0);
check(`(v) a dip start is written only by a pass decided as a dip before the network (${bad.v.length}${show(bad.v)})`, bad.v.length === 0);
check(`(vii) a pass made with an origin no longer the main host's writes nothing (${bad.vii.length}${show(bad.vii)})`, bad.vii.length === 0);
check(`the outside start is never dropped on a write that did not land (${bad.keep.length}${show(bad.keep)})`, bad.keep.length === 0);
check(`a start exactly at the limit is still a dip (${bad.limit.length}${show(bad.limit)})`, bad.limit.length === 0);
check(`a start that is not a time (malformed, 0, negative, fractional, in the future) counts as none (${bad.notStart.length}${show(bad.notStart)})`, bad.notStart.length === 0);
check(`a high unreadable at the commit moves no height, runs no notice and writes nothing (${bad.unread.length}${show(bad.unread)})`, bad.unread.length === 0);
check(`both a stored and an outside start valid: the earlier one is the dip's start (${bad.earlier.length}${show(bad.earlier)})`, bad.earlier.length === 0);
check(`a pass that skipped statuses under another high than the one at the commit is inert (${bad.otherHigh.length}${show(bad.otherHigh)})`, bad.otherHigh.length === 0);
check(`no write leaves the stored value as it was (${bad.idle.length}${show(bad.idle)})`, bad.idle.length === 0);
check(`an outside start of another high or origin is never this dip's start (${bad.scope.length}${show(bad.scope)})`, bad.scope.length === 0);
check(`a notice or gone step may run exactly when heights may move (history.ts gates both on one condition) (${bad.eq.length}${show(bad.eq)})`, bad.eq.length === 0);

// (vi) from every readable state, with writes landing or refused for good, a main host that stays under the high: the
// passes (a quarter of the limit apart) read statuses again within the limit plus one pass. Each pass decides before
// the network (beforeOf) and commits (tipHighTransition) as history.ts does. A store that refuses reads refuses the
// history read too, so no pass runs; it is not a state here. With writes landing, resuming means the pass reads and
// moves heights; with writes refused for good it means the pass reads (no height can move before a raise lands, (iii),
// and a store refusing that write refuses the history rows too).
const late = [], relapsed = [];
let runs = 0;
for (const [sk, stored0] of Object.entries(storedKinds)) {
  if (!stored0.ok) continue;
  for (const [ok, outside0] of Object.entries(outsideKinds)) for (const writes of ["land", "refused"]) {
    runs++;
    let value = stored0.value, outside = outside0, now = N, resumed = -1;
    for (let i = 0; i < 12; i++, now += L / 4) {
      const before = beforeOf(tipHighClass({ ok: true, value }, outside, T, now, ORIGIN));
      const tr = tipHighTransition({ stored: { ok: true, value }, outside, tip: T, now, passOrigin: ORIGIN, originNow: ORIGIN, before });
      const landed = !!tr.write && writes === "land";
      if (landed) value = tr.write;
      const out = !tr.write || landed ? tr.ifLanded : tr.ifFailed;
      outside = out.start;
      const reading = before.kind === "read" && (out.heights || writes === "refused");
      if (reading && resumed < 0) resumed = i;
      else if (!reading && resumed >= 0 && !relapsed.some((r) => r.startsWith(`${sk} | outside ${ok} | writes ${writes}`))) relapsed.push(`${sk} | outside ${ok} | writes ${writes}: pass ${i} after ${resumed}`);
    }
    if (resumed < 0 || resumed > 5) late.push(`${sk} | outside ${ok} | writes ${writes}: ${resumed < 0 ? "never" : `pass ${resumed}`}`);
  }
}
check(`(vi) from all ${runs} readable states, writes landing or refused for good, reads resume within the limit plus one pass (${late.length} late${late.length ? "; first: " + late[0] : ""})`, late.length === 0);
check(`(vi) ...and every pass after the first reading one reads too, over 12 passes (${relapsed.length} relapses${relapsed.length ? "; first: " + relapsed[0] : ""})`, relapsed.length === 0);

done("tiphigh-table");
