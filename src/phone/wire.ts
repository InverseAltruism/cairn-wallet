// The messages between the phone's Worker and the app process: JSON text over one MessagePort, read in the order sent.
// The app process (android/, CoreHost.kt) reads the envelope only (`k`, the numbers, a store's `area`, `op`, `key` and
// `by`) and passes `val`, `body` and `origin` on as they are.
/** The two folders of the file store (FileStore.kt). */
export type Area = "local" | "forced";
export type StoreAsk = { op: "get" | "del" | "bytes"; key: string; by: number } | { op: "set"; key: string; val: string; by: number } | { op: "clear" | "keys"; by: number };
/** `err`: what failed; else what the operation gives: the text at the key (null: none), its size, or the names. */
export type StoreAnswer = { err?: string; val?: string | null; n?: number; names?: string[] };

/** What the Worker sends. `to` is the `id` of the page's message an answer belongs to. */
export type ToApp =
  | ({ k: "store"; id: number; area: Area } & StoreAsk)
  | { k: "show"; id: number }
  | { k: "raise" }
  | { k: "queued"; n: number }
  | { k: "answer"; to: number; body: string }
  | { k: "event"; page: number; body: string }
  | { k: "locked" }
  | { k: "done"; id: number };
/** What the app process sends. `wallet`: a message of one of the wallet's own pages; `page`: one of a site's page, with
 *  the number the app gave that page and the origin WebView named (an empty `body`: the page is there, and asks nothing
 *  yet); `gone`: that page was left; `closed`: the approval, by the user, or, `empty`, by its own page; `lock`: lock now; `front`: the app is in front again, after
 *  longer than the user allows where `lock` says so. The last two are answered `done`. */
export type FromApp =
  | ({ k: "store"; id: number } & StoreAnswer)
  | { k: "shown"; id: number; opened: boolean }
  | { k: "wallet"; id: number; body: string }
  | { k: "page"; id: number; page: number; origin: string; body: string }
  | { k: "gone"; page: number }
  | { k: "closed"; empty: boolean }
  | { k: "lock"; id: number }
  | { k: "front"; id: number; lock: boolean };
