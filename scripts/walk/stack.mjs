// The walk's side of the private network (cairn scripts/testnet/, whose CLI the walk is given by path): the walk's
// configuration, what `testnet.mjs check` printed, and the refusal of a network the walk cannot run on. The walk needs
// both machines (primary for cairn-substrate.com; clarvis for clarvis.cairn-substrate.com and wallet.cairn-pool.com),
// each front answering for each of its names, all four nodes past H naming the network's H and K, the machines linked
// and no switch on. docs/TESTING.md, "The walk".
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { isAbsolute, normalize } from "node:path";

const refuse = (why) => { throw new Error(`walk refused: ${why}`); };
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const absolute = (v) => typeof v === "string" && isAbsolute(v) && normalize(v) === v;

/** The machines the walk needs, as the wallet names its hosts (src/core/sources.ts): the fronts' machine names. */
export const MACHINES = Object.freeze(["primary", "clarvis"]);
/** The network's nodes, each of which must be past H. */
export const NODES = Object.freeze(["n1", "n1b", "n2", "n2b"]);

/**
 * The walk's configuration, parsed once: `testnet` the network's configuration file, `out` the run's output folder (new
 * or empty), `floor` the test build's light-client floor, `page` its header page, `headed` whether Chrome shows.
 * Every field is required and an unknown one is refused.
 */
export function parseWalkConfig(json) {
  if (!isObj(json)) refuse("the walk configuration is not a JSON object");
  const known = ["testnet", "out", "floor", "page", "headed"];
  for (const k of Object.keys(json)) if (!known.includes(k)) refuse(`the walk configuration has a field it does not know: ${k}`);
  for (const k of known) if (!(k in json)) refuse(`the walk configuration has no ${k}`);
  const { testnet, out, floor, page, headed } = json;
  if (!absolute(testnet)) refuse(`testnet ${JSON.stringify(testnet)} is not an absolute, normalized path`);
  if (!absolute(out)) refuse(`out ${JSON.stringify(out)} is not an absolute, normalized path`);
  if (existsSync(out) && readdirSync(out).length) refuse(`out ${out} holds files of another run; a run writes into a new or empty folder`);
  for (const [k, v] of [["floor", floor], ["page", page]]) if (!Number.isSafeInteger(v) || v < 1) refuse(`${k} ${JSON.stringify(v)} is not a whole number of 1 or more`);
  if (typeof headed !== "boolean") refuse(`headed ${JSON.stringify(headed)} is not true or false`);
  return Object.freeze({ testnet, out, floor, page, headed });
}
export const readWalkConfig = (file) => parseWalkConfig(JSON.parse(readFileSync(file, "utf8")));

/** What `testnet.mjs check` printed: each node's tip and rules, each front's answer per name, the switches. */
export function readCheck(text) {
  const nodes = {}, fronts = {}, switches = {};
  let linked = null;
  for (const line of String(text).split("\n")) {
    let m;
    if ((m = /^tip (n1|n1b|n2|n2b) (\d+) (0x[0-9a-f]{64})\s+peers/.exec(line))) (nodes[m[1]] ??= {}).tip = Number(m[2]);
    else if ((m = /^(n1|n1b|n2|n2b): .*\/rules switch_on_height (\d+|null) key_records_from (\d+|null)$/.exec(line))) Object.assign((nodes[m[1]] ??= {}), { h: Number(m[2]), k: Number(m[3]) });
    else if ((m = /^(\w+) front https:\/\/([a-z0-9.-]+) \(127\.0\.0\.1:\d+\): (answers, tipHeight (\d+)|no answer)$/.exec(line))) (fronts[m[1]] ??= {})[m[2]] = m[4] === undefined ? null : Number(m[4]);
    else if ((m = /^switch partition (on|off); machines (linked|apart)/.exec(line))) { switches.partition = m[1] === "on"; linked = m[2] === "linked"; }
    else if ((m = /^switch (still|drop):(\w+) (on|off)/.exec(line))) switches[`${m[1]}:${m[2]}`] = m[3] === "on";
  }
  return { nodes, fronts, switches, linked };
}

/**
 * Why the walk cannot run on this network, or null. `stack` is launch.mjs readStack's reading of endpoints.json, `seen`
 * readCheck's of the check that ended with `code`.
 */
export function stackRefusal(stack, seen, code) {
  if (code !== 0) return `testnet check exited ${code}; the walk runs only on a network whose check passes`;
  const machines = stack.fronts.map((f) => f.machine).sort();
  if (machines.join() !== [...MACHINES].sort().join()) return `the network has the machines ${machines.join(", ") || "none"}; the walk needs both, ${MACHINES.join(" and ")}`;
  for (const f of stack.fronts) for (const host of f.hosts) {
    const tip = seen.fronts[f.machine]?.[host];
    if (!Number.isSafeInteger(tip)) return `machine ${f.machine}'s front does not answer for ${host} in the check`;
  }
  for (const n of NODES) {
    const v = seen.nodes[n];
    if (!v || !Number.isSafeInteger(v.tip)) return `node ${n} gave no tip in the check`;
    if (v.h !== stack.pqHeight || v.k !== stack.keyRecordsFrom) return `node ${n} names H ${v.h} and K ${v.k}, not the network's ${stack.pqHeight} and ${stack.keyRecordsFrom}`;
    if (v.tip <= stack.pqHeight) return `node ${n} is at ${v.tip}, not past H ${stack.pqHeight}: the walk runs past H only`;
  }
  if (seen.linked !== true) return "the machines are apart; a walk starts with them linked";
  const on = Object.entries(seen.switches).filter(([, v]) => v === true).map(([k]) => k);
  if (on.length) return `switches on at the start: ${on.join(", ")}; a walk starts with every switch off`;
  return null;
}
