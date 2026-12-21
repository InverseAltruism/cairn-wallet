// The words a page was given against the password in this unlocked session (Wallet.showWords): only a copy of those is
// compared (Wallet.checkWords), so a copy sent without the password learns nothing of which of its words are right. In
// chrome.storage.session, where a worker Chrome stopped and started again finds them; the end of the session clears them.
import type { Store } from "./storage.js";

/** chrome.storage.session key: the digests (walletkeys.ts digestOf) of the words shown, the newest last. */
export const SHOWN_WORDS_KEY = "shownWords";
/** So many digests are kept, the newest. */
const KEPT = 8;
const digestsOf = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((d): d is string => typeof d === "string") : []);

export class ShownWords {
  /** Where there is no session store (tests, the dev page). */
  private mem: string[] = [];
  private chain: Promise<unknown> = Promise.resolve();
  constructor(private readonly session: Store | null) {}

  private async read(): Promise<string[]> { return this.session ? digestsOf(await this.session.get(SHOWN_WORDS_KEY)) : this.mem; }
  private async write(l: string[]): Promise<void> {
    if (!this.session) { this.mem = l; return; }
    if (l.length) await this.session.set(SHOWN_WORDS_KEY, l); else await this.session.del(SHOWN_WORDS_KEY);
  }
  /** One change at a time, so that two pages' notes do not drop each other. */
  private turn<T>(run: () => Promise<T>): Promise<T> {
    const mine = this.chain.then(run, run);
    this.chain = mine.catch(() => undefined);
    return mine;
  }
  note(digest: string): Promise<void> { return this.turn(async () => this.write([...(await this.read()).filter((d) => d !== digest), digest].slice(-KEPT))); }
  has(digest: string): Promise<boolean> { return this.turn(async () => (await this.read()).includes(digest)); }
  /** Forgets `digest`, or every one. */
  forget(digest?: string): Promise<void> { return this.turn(async () => this.write(digest === undefined ? [] : (await this.read()).filter((d) => d !== digest))); }
}
