// What the servers ask for a transaction now, when every one of them refused it for its price (submitverdict.ts
// NODE_PRICE). A node's price is its operator's, not a rule of the chain, so a wallet that knows one number only stops
// sending on the day operators raise theirs. Asked from `/rules`, and only after such a refusal.
import type { NetFetch } from "./net.js";
import { foregroundFetch } from "./netgate.js";
import { DEFAULT_RPC, RPC_PATH, hostList, isLoopbackUrl, routeOf, serving } from "./sources.js";
import { readJson } from "./machines.js";

type Price = { perTx: number; perByte: number };
const obj = (x: unknown): Record<string, unknown> => (x !== null && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const amount = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

/** The price from the fork height a node's `/rules` names, or null when the body names none. */
export function nodePriceOf(body: unknown): Price | null {
  const b = obj(body), p = obj(obj(b.from_switch_on).node_min_fee);
  return b.ok === true && amount(p.per_tx) && amount(p.per_byte) ? { perTx: p.per_tx, perByte: p.per_byte } : null;
}
/** The lowest fee above `refused` that one of the RPC's servers asks for a transaction of `bytes` bytes, at most `cap` (the
 *  most this wallet offers for that transaction on the servers' word, node.ts signSubmit); "over" when every fee named above `refused` is past
 *  `cap`; null when none names one. */
export async function askedFee(rpc: string, bytes: number, refused: number, cap: number, fetchImpl: NetFetch = foregroundFetch): Promise<number | "over" | null> {
  const bases = rpc !== DEFAULT_RPC && isLoopbackUrl(rpc) ? [rpc] : serving("rpc", hostList()).map((h) => routeOf(h, RPC_PATH));
  const got = await Promise.all(bases.map((b) => readJson(fetchImpl, `${b}/rules`, nodePriceOf, "price")));
  const above = got.flatMap((p) => (typeof p === "object" ? [Math.max(p.perTx, p.perByte * bytes)] : [])).filter((n) => n > refused);
  const asks = above.filter((n) => n <= cap); // MUTATE_PRICE_RANGE
  return asks.length ? Math.min(...asks) : above.length ? "over" : null;
}
