// The rules for the endpoints a user sets. The default hosts and the origin rule are in sources.ts.
import { DEFAULT_RPC, isLoopbackUrl } from "./sources.js";

// L5 (CSP-LOCALHOST / setRpc validation): a custom RPC/API endpoint must be an https:// origin (or a
// loopback http for local dev) with NO embedded credentials; otherwise `setRpc("https://user:pass@evil")`
// or a plain-http remote could exfiltrate via the userinfo or be trivially MITM'd. The wallet still treats
// any custom RPC as UNTRUSTED (TXB-1 verifies values; namespv SPV-verifies names); this just blocks the
// obviously-unsafe URL shapes before they're stored/used.
export function validRpcUrl(u: string): boolean {
  let x: URL;
  try { x = new URL(String(u)); } catch { return false; }
  if (x.username || x.password) return false;                 // reject https://user:pass@host credential leak
  if (x.protocol === "https:") return true;
  if (x.protocol === "http:" && (x.hostname === "127.0.0.1" || x.hostname === "localhost")) return true; // loopback dev only
  return false;
}
export const RPC_URL_ERR = "endpoint must be an https:// URL (or http://localhost for dev), with no embedded credentials";
// The node RPC is the Cairn proxy or a node on this computer: the manifest grants host access to nothing
// else, so a remote RPC could not be reached (remote RPCs are a future option). Ports are free.
export function rpcAllowed(u: string): boolean {
  return u === DEFAULT_RPC || isLoopbackUrl(u);
}
export const RPC_LOCAL_ERR = "RPC must be the Cairn proxy or a node on this computer (http://127.0.0.1:<port> or http://localhost:<port>)";
// The API and the trade API pass sources.ts fixedHostAllowed (a default host or a node on this computer, never the saved
// server): another value is refused when set and ignored when a store from an older release holds it.
export const API_LOCAL_ERR = "must be the Cairn server or a node on this computer (http://127.0.0.1:<port> or http://localhost:<port>)";
