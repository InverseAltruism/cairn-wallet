// Whether a transaction this wallet sent is included, derived from chain reads, not the clock. Used for
// display (the history markers and the merge line); the reconcile submits nothing (test/inclusion-chain.test.mjs).

/** A row still not included this many blocks past the tip at submit shows the standing notice. */
export const INCLUSION_NOTICE_BLOCKS = 10;
/** Input outpoints kept on a history row for the "spent" check. */
export const INCLUSION_INPUTS_KEPT = 8;
/** Status reads per reconcile, newest rows first. */
export const INCLUSION_READS_MAX = 8;
/** A gone row is status-read once per this many blocks, so a later "mined" still undoes it. */
export const INCLUSION_GONE_READ_INTERVAL = 100;

/**
 * One status read, as the RPC reports it (one source: the wallet cannot check it). `definite` (unknown only):
 * the source looked completely, so the tx is not mined there; without it the source could not look.
 */
export type TxInclusion = { state: "mined" | "pending" | "unknown"; height?: number; definite?: boolean };

/**
 * included: mined. spent: definitely not mined, and a kept input is missing from the MINED utxo set (`mined`,
 * `txid:vout` keys), so a different mined transaction spent it; our own pending tx leaves its inputs there.
 * noreading: no status, a status that could not look, or no mined set: says nothing either way.
 * open: anything else.
 */
export function inclusionVerdict(st: TxInclusion | null, inputs: unknown, mined: ReadonlySet<string> | null): "included" | "spent" | "open" | "noreading" {
  if (st?.state === "mined") return "included";
  if (!st) return "noreading";
  if (st.state !== "unknown") return "open";
  if (st.definite !== true || !mined) return "noreading";
  return Array.isArray(inputs) && inputs.some((op) => typeof op === "string" && !mined.has(op)) ? "spent" : "open";
}

/** Whether a payment seen mined at `minedAt` (a height; 0 while no main tip stamped it) lies INCLUSION_NOTICE_BLOCKS deep
 *  at `tip`, and so is no longer watched. */
export const isDeep = (row: { minedAt?: number }, tip: number): boolean =>
  Number(row.minedAt) > 0 && tip - Number(row.minedAt) + 1 >= INCLUSION_NOTICE_BLOCKS; // MUTATE_DEEP_AT_ONCE

/**
 * A payment's watch on a reading that it is mined: its height (`height`, the main host's "mined" at this pass) or, the
 * first time or after a not-mined reading without one, the main tip of the pass (`tip`), or 0 while no main tip is read;
 * a not-mined reading before is undone. Once it lies deep at `tip` the watch ends (`minedAt` dropped, the row stays confirmed). Returns true on a
 * change.
 */
export function minedStep(row: { minedAt?: number; unminedTip?: number }, height: number | undefined, tip: number | null): boolean {
  const was = JSON.stringify([row.minedAt, row.unminedTip]), again = Number(row.unminedTip) > 0;
  delete row.unminedTip;
  if (Number(height) > 0) row.minedAt = Number(height);
  else if (again || !(Number(row.minedAt) > 0)) row.minedAt = tip ?? 0;
  if (tip !== null && isDeep(row, tip)) delete row.minedAt;
  return JSON.stringify([row.minedAt, row.unminedTip]) !== was;
}

/**
 * A watched payment on a definite reading at `tip` that it is not mined (pending, or unknown where the host looked
 * completely): as `gone`, only once it held at two different tips does the row lose `confirmed` (and its watch), so a
 * wrong or racing read is undone by the next "mined". Returns true on a change.
 */
export function unminedStep(row: { confirmed?: boolean; minedAt?: number; unminedTip?: number }, tip: number): boolean {
  if (!(Number(row.unminedTip) > 0)) { row.unminedTip = tip; return true; }
  if (tip <= Number(row.unminedTip)) return false;
  delete row.confirmed; delete row.minedAt; delete row.unminedTip;
  return true;
}
/** A status that says the transaction is not mined, on a host that looked: held in its pool, or unknown after a
 *  complete look. */
export const notMined = (st: TxInclusion | null): boolean => st?.state === "pending" || (st?.state === "unknown" && st.definite === true);

/**
 * Applies one fresh reading at `tip` to a row: `gone` only once "spent" held at two different tips, and any
 * other fresh reading clears it, so a wrong or racing read is undone by the next one. Returns true on a change.
 */
export function goneStep(row: { goneTip?: number; gone?: boolean }, verdict: "spent" | "open", tip: number): boolean {
  if (verdict === "open") {
    if (row.goneTip === undefined && !row.gone) return false;
    delete row.goneTip; delete row.gone;
    return true;
  }
  if (!(Number(row.goneTip) > 0)) { row.goneTip = tip; return true; }
  if (tip > Number(row.goneTip) && !row.gone) { row.gone = true; return true; }
  return false;
}

/** The history marker for a row: null once included, and for a row whose submit was answered until it has the notice. */
export function inclusionMark(row: { maybe?: unknown; stuck?: unknown; gone?: unknown }): "sent" | "stuck" | "gone" | null {
  if (row.gone) return "gone";
  if (!row.maybe) return row.stuck ? "stuck" : null; // MUTATE_ANSWERED_NOTICE
  return row.stuck ? "stuck" : "sent";
}
