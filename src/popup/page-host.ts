// What the wallet's own pages ask of the shell that shows them: here the extension's. The phone's build takes
// src/phone/page-host.ts in its place (scripts/build-phone.mjs), which gives the same names; no other page names a shell.
// No dynamic import here: every page holds this module, and approve.js and upgrade.js are built without code splitting.
import { APPROVE_REARM } from "../approve-window.js";

const chrome: any = (globalThis as any).chrome;
/** The worker's reply to a page's call, as it sent it. */
export type Reply = { ok?: boolean; result?: any; error?: string } | undefined;

/** Whether a worker answers this page (else the popup drives a Wallet of its own, popup-bridge.ts). */
export const EXT: boolean = !!(chrome?.runtime?.sendMessage);
/** Whether the wallet can use a node on the device it runs on: Settings offers one, and takes its address. */
export const LOCAL_NODES: boolean = true;
/** Sends the worker a call of the popup's table; rejects when the channel broke and no reply will come. */
export function ask(method: string, args: unknown[]): Promise<Reply> {
  return new Promise((res, rej) => chrome.runtime.sendMessage({ kind: "popup", method, args }, (r: Reply) => {
    if (chrome.runtime.lastError) return rej(new Error(chrome.runtime.lastError.message));
    res(r);
  }));
}
/** Runs `rearm` when the shell is about to raise this window; the shell raises it once `rearm` has run. Only the
 *  extension's own tabless contexts are heard: a content script's sender carries its tab. */
export function onRearm(rearm: () => void): void {
  chrome.runtime.onMessage.addListener((m: any, sender: any, reply: (v: unknown) => void) => {
    if (m?.kind !== APPROVE_REARM || sender?.id !== chrome.runtime.id || sender?.tab) return;
    rearm();
    reply({ ok: true });
  });
}
/** Runs `locked` when the unlocked session ended, whoever ended it; what it returns ends when the page shows no more of it. */
export function onLocked(locked: () => unknown): void {
  chrome?.storage?.session?.onChanged?.addListener?.((c: Record<string, { newValue?: unknown }>) => { if ("session" in c && c.session?.newValue === undefined) void locked(); });
}
/** Whether the wallet may reach `origins` (host-match patterns), asking the user where the shell needs his consent. */
export async function allowOrigins(origins: string[]): Promise<boolean> {
  if (!chrome?.permissions?.request) return true;
  if (await chrome.permissions.contains({ origins })) return true;
  return await chrome.permissions.request({ origins });
}
/** Closes this page's window. */
export function closePage(): void { window.close(); }
