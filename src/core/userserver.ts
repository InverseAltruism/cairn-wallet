// The server a user saves in Settings: the stored key `userServer` and the check a save runs. The check reads fixed
// routes only (the tip, the header at this release's newest table height, the name-history of the public name
// `cairn`), so it sends nothing of the user's: no address, name or transaction (test/user-server.test.mjs).
import { BLOCK_CAP_BYTES, netFetch, type NetFetch } from "./net.js";
import { FAMILIES, RPC_PATH, allowProbe, serverAddress, serverOrigin, type AddressProblem, type Family, type Layout } from "./sources.js";
import { SPV_ANCHORS } from "./spvanchors.js";
import { SPV_NEWEST_HEIGHT } from "./spvnewest.js";

/** The stored key, written only for a server a save check recognised. `vault`: the id of the vault it was saved under
 *  (Wallet.vaultId); a record of another vault is not used. `first`: the user put it first; absent reads false. */
export type SavedServer = { v: 1; vault: string; origin: string; layout: Layout; provides: readonly Family[]; first: boolean };
export const USER_SERVER_KEY = "userServer";

/** What a save check found: the routes to save, or why not. address: not a server the user may save, with the reason
 *  ([X2] and its cases). noAnswer: no usable answer from the address's origin ([X15]); a redirect reads so, and so does a server without CORS when the user restricted the wallet's site
 *  access in Chrome (with the shipped access Chrome asks it no CORS), since a no-cors request, the only way to tell,
 *  must follow redirects (test/user-server-chrome.test.mjs). behind: its tip is below this release's newest table
 *  height ([X15_BEHIND]). otherNetwork: its block at that height is another ([X16]). */
export type ServerCheck =
  | { ok: true; origin: string; layout: Layout; provides: Family[] }
  | { ok: false; why: "address"; problem: AddressProblem }
  | { ok: false; why: "noAnswer" | "behind" | "otherNetwork"; origin: string };

/** The saved key in its one shape, or null for anything else (a foreign or damaged value is not used). */
export function parseSaved(raw: unknown): SavedServer | null {
  const r = raw as Partial<SavedServer> | null | undefined;
  if (!r || typeof r !== "object" || r.v !== 1 || typeof r.vault !== "string" || !r.vault || typeof r.origin !== "string" || serverOrigin(r.origin) !== r.origin) return null;
  const provides = Array.isArray(r.provides) ? r.provides : null;
  if (!provides || !provides.every((f) => FAMILIES.includes(f))) return null;
  if (!layoutFits(r.layout, provides)) return null;
  return { v: 1, vault: r.vault, origin: r.origin, layout: r.layout!, provides: [...provides], first: r.first === true };
}

/** A layout and its families as a check finds them: cairn's serve rpc and headers and maybe names, a bare node rpc
 *  only. */
function layoutFits(layout: unknown, provides: readonly Family[]): layout is SavedServer["layout"] {
  const has = (f: Family) => provides.includes(f);
  if (layout === "cairn") return has("rpc") && has("headers") && provides.length === new Set(provides).size;
  return layout === "node" && provides.length === 1 && has("rpc");
}

/** The key a save writes, under `vault`, for what the popup hands over (a check's result): `first` false. Throws on any
 *  other shape, and with no vault. */
export function savedOf(given: unknown, vault: string | null): SavedServer {
  const g = given as { origin?: unknown; layout?: unknown; provides?: unknown } | null | undefined;
  const s = parseSaved({ v: 1, vault, origin: g?.origin, layout: g?.layout, provides: g?.provides, first: false });
  if (!s) throw new Error("not a server check's result");
  return s;
}

const height = (j: unknown): number | null => {
  const n = Number((j as { height?: unknown } | null)?.height);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
const hex = (h: unknown): string => String(h ?? "").toLowerCase().replace(/^0x/, "");

/** Runs the save check on `input`. Every answer the check does not use, and every failure, is "noAnswer". */
export async function checkServer(input: string, fetchImpl: NetFetch = netFetch): Promise<ServerCheck> {
  const a = serverAddress(input);
  if (!("origin" in a)) return { ok: false, why: "address", problem: a.problem };
  const { origin } = a;
  const none: ServerCheck = { ok: false, why: "noAnswer", origin };
  const end = allowProbe(origin);
  try {
    const get = async (path: string, capBytes?: number): Promise<{ status: number; body: unknown }> => {
      const r = await fetchImpl(origin + path, capBytes === undefined ? {} : { capBytes });
      let body: unknown = null;
      try { body = await r.json(); } catch { body = null; }
      return { status: r.status, body };
    };
    const c = await get(RPC_PATH + "/tip");
    let tip = height(c.body), layout: Layout = "cairn";
    // A bare node serves its RPC at the root; behind a proxy its /api path may answer 404, 400 or 403, so any answer
    // there without a tip asks /tip (a server that does not answer has thrown before this line).
    if (tip === null) { tip = height((await get("/tip")).body); layout = "node"; }
    if (tip === null) return none;
    if (tip < SPV_NEWEST_HEIGHT) return { ok: false, why: "behind", origin };
    const at = layout === "cairn" ? (await get(`/api/headers/${SPV_NEWEST_HEIGHT}/1`)).body as { headers?: { hash?: unknown }[] } | null : null;
    const hash = layout === "cairn" ? at?.headers?.[0]?.hash : ((await get(`/block/height/${SPV_NEWEST_HEIGHT}`, BLOCK_CAP_BYTES)).body as { hash?: unknown } | null)?.hash;
    if (typeof hash !== "string" || !/^(0x)?[0-9a-fA-F]{64}$/.test(hash)) return none;
    if (hex(hash) !== hex(SPV_ANCHORS[SPV_ANCHORS.length - 1])) return { ok: false, why: "otherNetwork", origin };
    if (layout === "node") return { ok: true, origin, layout, provides: ["rpc"] };
    const names = await get("/trade/api/cairnx/name-history/cairn").catch(() => null);
    const named = names?.status === 200 && (names.body as { ok?: unknown } | null)?.ok === true;
    return { ok: true, origin, layout, provides: named ? ["rpc", "headers", "names"] : ["rpc", "headers"] };
  } catch {
    return none;
  } finally { end(); }
}
