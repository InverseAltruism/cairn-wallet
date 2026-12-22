// The Android app process, for the tests of the phone's Worker (src/phone/shell.ts): the other end of its port, speaking
// wire.ts as android/ does. The files are two maps that outlive a Worker; the wallet's pages and the sites' pages are
// calls. `stores.hold` keeps the store from answering until it is called; `show` says how the app answers an approval.
export function phoneApp({ files = { local: new Map(), forced: new Map() }, show = () => true } = {}) {
  const { port1, port2 } = new MessageChannel();
  const seen = { shows: 0, raises: 0, queued: [], locked: 0, events: [], asks: [] };
  const stores = { files, held: null, dropped: 0, hold() { this.held = []; }, release() { const h = this.held ?? []; this.held = null; for (const f of h) f(); } };
  let n = 0;
  const waiting = new Map(), done = new Map();
  const post = (m) => port1.postMessage(JSON.stringify(m));
  function store({ id, area, op, key, val, by }) {
    const run = () => {
      const f = files[area];
      if (["set", "del", "clear"].includes(op) && Date.now() > by) { stores.dropped++; return post({ k: "store", id, err: "too late" }); }
      if (op === "get") return post({ k: "store", id, val: f.get(key) ?? null });
      if (op === "bytes") return post({ k: "store", id, n: f.get(key)?.length ?? 0 });
      if (op === "keys") return post({ k: "store", id, names: [...f.keys()] });
      if (op === "set") f.set(key, val); else if (op === "del") f.delete(key); else f.clear();
      return post({ k: "store", id });
    };
    seen.asks.push({ area, op, key });
    if (stores.held) stores.held.push(run); else run();
  }
  port1.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.k === "store") store(m);
    else if (m.k === "show") { seen.shows++; const opened = show(); if (opened !== null) post({ k: "shown", id: m.id, opened }); }
    else if (m.k === "raise") seen.raises++;
    else if (m.k === "queued") seen.queued.push(m.n);
    else if (m.k === "locked") seen.locked++;
    else if (m.k === "answer") { waiting.get(m.to)?.(JSON.parse(m.body)); waiting.delete(m.to); }
    else if (m.k === "event") seen.events.push({ page: m.page, ...JSON.parse(m.body) });
    else if (m.k === "done") { done.get(m.id)?.(); done.delete(m.id); }
  };
  const whenDone = (m) => new Promise((res) => { const id = ++n; done.set(id, res); post({ ...m, id }); });
  return {
    port: port2, post, seen, stores,
    /** A call of one of the wallet's pages: the reply the page's `ask` gets. */
    wallet(method, ...args) { return new Promise((res) => { const id = ++n; waiting.set(id, (a) => res(a.reply)); post({ k: "wallet", id, body: JSON.stringify({ id: 1, method, args }) }); }); },
    /** A request of page `page` of a site; `reply` is set when it is answered. */
    page(page, origin, method, params) {
      const r = { reply: undefined }, id = ++n;
      waiting.set(id, (a) => { r.reply = a.res; });
      post({ k: "page", id, page, origin, body: method ? JSON.stringify({ id: "x", method, params }) : "" });
      return r;
    },
    gone: (page) => post({ k: "gone", page }),
    /** The approval is closed: by the user, or, `empty`, by its own page, which found no request. */
    closed: (empty = false) => post({ k: "closed", empty }),
    lock: () => whenDone({ k: "lock" }),
    front: (lock = false) => whenDone({ k: "front", lock }),
  };
}
