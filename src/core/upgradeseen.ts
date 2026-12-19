// What the upgrade's card on the main screen last saw of each account: whether it could pay for its record when it was
// the open account, or when the upgrade's page read every account (Wallet.upgradeOffer, Wallet.upgradeRows). So the card
// asks nothing of an account the popup does not show. A display hint for the card alone: the run and the signer never
// read it, and the page reads every account afresh.
import type { Store } from "./storage.js";

/** The stored key: per address in lower case, true when the account could pay when last seen. */
export const UPGRADE_SEEN_KEY = "upgradeSeen";

export class UpgradeSeen {
  // Bumped by clear(): a note begun before a reset writes nothing after it.
  private gen = 0;

  constructor(private readonly store: Store) {}

  /** What was seen, of the accounts in `addrs` only. */
  async read(addrs: readonly string[]): Promise<Map<string, boolean>> {
    const raw: unknown = await this.store.get(UPGRADE_SEEN_KEY);
    const kept = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    return new Map(addrs.map((a) => a.toLowerCase()).filter((a) => typeof kept[a] === "boolean").map((a) => [a, kept[a] as boolean]));
  }

  /** Keeps what was seen now (`now`) beside what was seen before, for the accounts in `addrs` only; writes only a change. */
  async note(now: ReadonlyMap<string, boolean>, addrs: readonly string[]): Promise<void> {
    const gen = this.gen, before = await this.read(addrs), next = new Map(before);
    for (const [a, can] of now) next.set(a.toLowerCase(), can);
    if (gen !== this.gen || (next.size === before.size && [...next].every(([a, can]) => before.get(a) === can))) return;
    await this.store.set(UPGRADE_SEEN_KEY, Object.fromEntries(next));
  }

  /** Stops every note begun before it; the caller deletes the stored key. */
  clear(): void { this.gen++; }
}
