// What the wallet's own pages ask of the shell that shows them, on a phone; it stands in for src/popup/page-host.ts. They
// reach the Worker through the app process, by the object the app puts into these pages alone (WalletView.kt). A message
// is one letter and a text: to the app `c` a call, `r` re-armed, `l` drawn as locked, `x` close; from it `a` an answer, `r`
// re-arm, `l` locked.
import type * as Extension from "../popup/page-host.js";

const app = (globalThis as unknown as { cairnApp: EventTarget & { postMessage(m: string): void } }).cairnApp;
export type Reply = Extension.Reply;
export const EXT: boolean = true;
export const LOCAL_NODES: boolean = false; // 127.0.0.1 is the phone itself

let seq = 0;
const waiting = new Map<number, (r: Reply) => void>();
const rearms: (() => void)[] = [], locks: (() => unknown)[] = [];
app.addEventListener("message", (e) => {
  const m = String((e as MessageEvent).data), rest = m.slice(1);
  if (m[0] === "a") { const { id, reply } = JSON.parse(rest); waiting.get(id)?.(reply); waiting.delete(id); }
  else if (m[0] === "r") { for (const f of rearms) f(); app.postMessage("r"); }
  else if (m[0] === "l") void Promise.allSettled(locks.map((f) => f())).then(() => app.postMessage("l"));
});
export function ask(method: string, args: unknown[]): Promise<Reply> {
  return new Promise((res) => { const id = ++seq; waiting.set(id, res); app.postMessage(`c${JSON.stringify({ id, method, args })}`); });
}
export function onRearm(rearm: () => void): void { rearms.push(rearm); }
export function onLocked(locked: () => unknown): void { locks.push(locked); }
export async function allowOrigins(): Promise<boolean> { return true; } // Android asks no user for it
export function closePage(): void { app.postMessage("x"); }

type Same<A extends B, B> = [A, B];
/** The two modules give the same names. */
export type SameNames = Same<typeof import("./page-host.js"), typeof Extension>;
