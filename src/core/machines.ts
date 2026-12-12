// A read asked of each server machine once, for the reads that compare machines (forkrules.ts `/rules`, keystate.ts
// `/key`). askHosts (hosts.ts) decides one request by the first answer; these reads want an answer from as many
// machines as answer, so they ask in an order of their own.
import { NetError, type NetFetch } from "./net.js";
import type { Host } from "./sources.js";

/** A host's reply to one read: its answer; "absent" when it works and gives none (a status below 500 other than 200, a
 *  body that is not the route's); "down" when it is not working (no response, a timeout, a 5xx) or `signal` ended the
 *  read. */
export type Got<T> = T | "absent" | "down";

/** The answer of `url` as `parse` reads its JSON body (null: not the route's), classified as Got. `tag` names the
 *  caller in the console line of a failed read. */
export async function readJson<T>(fetchImpl: NetFetch, url: string, parse: (body: unknown) => T | null, tag: string, signal?: AbortSignal): Promise<Got<T>> {
  let r: Response;
  try { r = await fetchImpl(url, signal ? { signal } : {}); }
  catch (e) { if (!signal?.aborted) console.warn(`[${tag}] ${url} not read:`, (e as Error)?.message ?? e); return "down"; }
  if (r.status >= 500) return "down";
  if (r.status !== 200) return "absent";
  try { return parse(await r.json()) ?? "absent"; }
  catch (e) {
    if (signal?.aborted) return "down";
    console.warn(`[${tag}] ${url} not read:`, (e as Error)?.message ?? e);
    return e instanceof NetError && e.cls !== "cap" ? "down" : "absent";
  }
}

/** The hosts that answered, each with its answer. */
export type Answered<T> = { host: Host; reply: T }[];

/**
 * The answers of `hosts` to `read`: one default per machine at once, and the next default of that machine (B after
 * clarvis) only when the one before is not working; the user's server only when `wantMore` holds of the defaults'
 * answers and a default is not working, or at once when `first` is "user". A working host without the route is asked
 * again on no other host of its machine: they serve the same node. Hosts that gave no answer are left out.
 */
export async function askMachines<T>(hosts: readonly Host[], first: "defaults" | "user", read: (host: Host) => Promise<Got<T>>, wantMore: (got: Answered<T>) => boolean, signal?: AbortSignal): Promise<Answered<T>> {
  type Rep = { host: Host; got: Got<T> } | null;
  const defaults = hosts.filter((h) => h.role === "default"), user = hosts.find((h) => h.role === "user");
  const one = async (host: Host): Promise<Rep> => ({ host, got: await read(host) });
  const userFirst = user && first === "user" ? one(user) : null;
  let down = false;
  const byMachine = await Promise.all([...new Set(defaults.map((h) => h.machine))].map(async (m): Promise<Rep> => {
    for (const h of defaults.filter((d) => d.machine === m)) {
      if (signal?.aborted) return null;
      const r = await one(h);
      if (r?.got !== "down") return r;
      down = true;
    }
    return null;
  }));
  const answers = (reps: readonly Rep[]): Answered<T> => reps.flatMap((r) => (r && r.got !== "absent" && r.got !== "down" ? [{ host: r.host, reply: r.got as T }] : []));
  const got = answers(byMachine);
  const late = user && !userFirst && down && !signal?.aborted && wantMore(got) ? one(user) : null;
  return [...got, ...answers([await (userFirst ?? late)])];
}
