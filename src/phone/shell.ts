// The phone's shell of the broker (worker/broker.ts), in the core page's Worker: it owns the Wallet, as background.ts does
// in the extension, and reaches the app process over one port (wire.ts), whose order it relies on. The app process names
// a page and its origin, opens the approval and writes the files; it decides nothing the broker decides.
import { Wallet } from "../core/wallet.js";
import { memoryStore, type Store } from "../core/storage.js";
import { PortRegistry, type EventPort } from "../core/events.js";
import { opaqueOrigin } from "../core/origin.js";
import { setDefaultsRecorder } from "../core/hosts.js";
import { silenceRecorder } from "../core/silence.js";
import { POPUP_READS } from "../popup-methods.js";
import { startBroker, thrownCode, type BrokerShell } from "../worker/broker.js";
import { fileStore } from "./filestore.js";
import type { Area, FromApp, StoreAnswer, StoreAsk, ToApp } from "./wire.js";

export interface AppPort { postMessage(m: string): void; onmessage: ((e: { data: any }) => void) | null }
/** How long a lock waits for a payment being signed or sent: signing takes seconds on a phone, and a lock in the middle
 *  refuses what the user has approved. */
export const LOCK_WAIT_MS = 180_000;
const EVERY_MS = 60_000;

/** Starts the wallet over `port`; `ownOrigin` is the origin of the wallet's own pages. */
export function startPhone(port: AppPort, ownOrigin: string): void {
  const post = (m: ToApp) => port.postMessage(JSON.stringify(m));
  let seq = 0;
  const waiting = new Map<number, (m: any) => void>();
  const asked = <A>(m: (id: number) => ToApp) => new Promise<A>((res) => { const id = ++seq; waiting.set(id, res); post(m(id)); });
  const store = (area: Area) => fileStore((q: StoreAsk) => asked<StoreAnswer>((id) => ({ k: "store", id, area, ...q })));

  // The session store is memory: a dead process is a locked wallet. The vault drops its key there when the session ends,
  // which is what the wallet's open pages wait for (page-host.ts onLocked), as in the extension.
  const memory = memoryStore();
  const session: Store = { get: memory.get, set: memory.set, async del(k) { const had = k === "session" && (await memory.get(k)) !== null; await memory.del(k); if (had) post({ k: "locked" }); } };
  const local = store("local");
  const wallet = new Wallet({ local, session, strict: store("forced") });
  const ready = wallet.init();
  const silence = silenceRecorder(local);
  setDefaultsRecorder(silence.note);

  // The sites' pages by the app's number: each is its own event port, and the key its open requests go by.
  type Page = EventPort & { origin: string };
  const pages = new Map<number, Page>(), registry = new PortRegistry();
  const pageOf = (n: number, origin: string): Page => {
    const known = pages.get(n);
    if (known) return known;
    const p: Page = { origin, postMessage: (m) => post({ k: "event", page: n, body: JSON.stringify(m) }) };
    pages.set(n, p);
    if (!opaqueOrigin(origin)) registry.add(origin, p);
    return p;
  };

  // Whether the approval is open, for the broker, which asks without waiting: true from the moment one is asked for, then
  // what the app answers, and false once it was closed.
  let open = false, queued = 0;
  let showing: Promise<{ opened: boolean }> | null = null;
  const show = (): Promise<{ opened: boolean }> => {
    if (showing) return showing;
    open = true;
    const mine = asked<{ opened: boolean }>((id) => ({ k: "show", id })).then(({ opened }) => {
      if (showing === mine) { showing = null; open = opened; }
      return { opened };
    });
    return (showing = mine);
  };
  const shell: BrokerShell = {
    showApproval: show,
    raiseApproval: () => { if (open) post({ k: "raise" }); },
    approvalOpen: () => open,
    showQueued: (n) => { queued = n; post({ k: "queued", n }); },
    emit: (origin, event, data) => registry.emitToOrigin(origin, event, data),
    ownOrigin: () => ownOrigin,
  };
  const broker = startBroker({ wallet, store: local, ready, shell, defaultsNotice: () => silence.notice() });

  /** The answer of `run` as a page gets it, once the wallet is there. */
  async function answered(run: () => unknown): Promise<{ ok: boolean; result?: unknown; code?: string; error?: string }> {
    try { await ready; }
    catch (e: any) { return { ok: false, code: "WALLET_UNAVAILABLE", error: e?.message ?? "wallet failed to initialize" }; }
    try { return { ok: true, result: await run() }; }
    catch (e: any) { return { ok: false, code: thrownCode(e), error: e?.message ?? String(e) }; }
  }
  // The uses of the wallet its pages wait for: a payment being signed or sent is one of them.
  const running = new Set<Promise<unknown>>();
  async function fromWallet(to: number, body: string): Promise<void> {
    const { id, method, args } = JSON.parse(body);
    const work = answered(() => broker.fromWallet({ method, args }));
    if (!POPUP_READS.has(method)) { running.add(work); void work.finally(() => running.delete(work)); }
    post({ k: "answer", to, body: JSON.stringify({ id, reply: await work }) });
  }
  async function fromPage(to: number, page: Page, body: string): Promise<void> {
    const { id, method, params } = JSON.parse(body);
    const reply = (res: unknown) => post({ k: "answer", to, body: JSON.stringify({ id, res }) });
    const r = await answered(() => broker.fromPage(page.origin, { method, params }, reply, page));
    if (!r.ok) reply(r);
  }
  async function lock(): Promise<void> {
    const until = Date.now() + LOCK_WAIT_MS;
    while (running.size && Date.now() < until) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([Promise.all(running), new Promise((res) => { timer = setTimeout(res, until - Date.now()); })]);
      clearTimeout(timer);
    }
    await broker.fromWallet({ method: "lock" });
  }
  const logged = (what: string) => (e: unknown) => console.error(`[phone] ${what} failed:`, e);

  const take: { [K in FromApp["k"]]: (m: Extract<FromApp, { k: K }>) => void } = {
    store: (m) => { waiting.get(m.id)?.(m); waiting.delete(m.id); },
    shown: (m) => { waiting.get(m.id)?.(m); waiting.delete(m.id); },
    wallet: (m) => { fromWallet(m.id, m.body).catch(logged("a call of the wallet's page")); },
    page: (m) => {
      if (m.origin === ownOrigin) return; // no site bears it; the wallet takes a request of its own origin for its own
      const page = pageOf(m.page, m.origin);
      if (m.body) fromPage(m.id, page, m.body).catch(logged("a page's request"));
    },
    gone: (m) => {
      const page = pages.get(m.page);
      if (!page) return;
      pages.delete(m.page);
      registry.remove(page.origin, page);
      broker.pageGone(page);
    },
    // Its page closes itself when it finds no request; one that came since was seen by nobody, and is asked for anew.
    closed: (m) => { open = false; showing = null; if (!m.empty) broker.approvalClosed(); else if (queued) void show(); },
    lock: (m) => { ready.then(lock).catch(logged("the lock")).finally(() => post({ k: "done", id: m.id })); },
    // What waited while the app was behind is asked now; the app opens no approval of its own accord.
    front: (m) => { ready.then(() => (m.lock ? lock() : broker.autoLock())).then(() => { if (queued && !open) void show(); }).catch(logged("the return to the front")).finally(() => post({ k: "done", id: m.id })); },
  };
  port.onmessage = (e) => { const m = JSON.parse(e.data) as FromApp; take[m.k]?.(m as never); };

  const flush = () => { ready.then(() => wallet.flushPending()).catch(() => { /* offline, or no wallet: the next turn tries again */ }); };
  flush();
  setInterval(() => { flush(); ready.then(() => broker.autoLock()).catch(logged("the idle lock")); }, EVERY_MS);
}
