// What the upgrade's page shows of the accounts: which can be upgraded now and why another cannot, and what opens each
// one. Pure, from what the wallet has read; no row says more than the network answered. Design: cairn
// docs/Plans/97-evidence/upgrade-design.md, sections 4 and 5.
import type { PubAcct } from "./vault.js";
import { noSuchCase, type AccountKind, type KindState } from "./accountkind.js";
import { normalizeMnemonic } from "./account.js";
import type { Mark, Origin, WalletKeys } from "./walletkeys.js";

/** Why an account is not offered: it holds less than an upgrade needs (poor), or enough with a reward that cannot be spent
 *  yet (reward); its key or its coins were not read (unread); the network's switch is not there yet, or the wallet cannot
 *  tell (early); its upgrade is under way (waiting) or done; its key is made by words or a key this wallet does not have
 *  (elsewhere), or another record of it waits (other); it has a new key alone and needs none (newOnly); it has a new key
 *  alone that the network names for nothing (unnamed). One reason is a warning only: it could be upgraded, and a payment
 *  of its own may still wait, which the nodes can drop once its record is mined (payment); the user may tick it. */
export type WhyNot = "poor" | "reward" | "unread" | "early" | "waiting" | "done" | "elsewhere" | "other" | "newOnly" | "unnamed" | "payment";
/** `keep`: what opens the account as long as it is not upgraded, the words of the wallet or its own private key. */
export interface UpgradeRow { addr: string; label: string; why: WhyNot | null; has: number | null; state: KindState; keep: "words" | "key" }
/** The coins of an account: what it can spend now, and its rewards that wait. */
export type Coins = { free: number; waiting: number };

/** `least`: what an account needs (upgrade.ts upgradeLeast); `origin`: what its old key comes from; `paying`: a payment of
 *  its own may still wait (history.ts paymentWaiting). */
export function rowOf(a: Pick<PubAcct, "addr" | "label">, s: AccountKind, coins: Coins | null, least: number, origin: Origin | null = null, paying = false): UpgradeRow {
  const keep = origin && origin !== "own" ? "words" : "key";
  const row = (why: WhyNot | null): UpgradeRow => ({ addr: a.addr, label: a.label, why, has: coins?.free ?? null, state: s.state, keep });
  switch (s.state) {
    case "newOnly": case "elsewhere": case "other": case "unnamed": return row(s.state);
    case "newForm": return row("newOnly"); // MUTATE_NEW_FORM_ROW
    case "confirmed": return row("done");
    case "upgrading": return row("waiting");
    case "unread": return row(s.why === "headers" || s.why === "rules" ? "early" : "unread");
    case "claimed": return row("unread");
    case "old": case "again":
      if (!coins) return row("unread");
      if (coins.free >= least) return row(paying ? "payment" : null); // MUTATE_PAYMENT_ROW
      return row(coins.free + coins.waiting >= least ? "reward" : "poor"); // MUTATE_REWARD
    default: return noSuchCase(s);
  }
}

/** What opens an account: words this wallet knows, by their digest; a private key of its own, old or new; or nothing this
 *  wallet has. */
export type Opens = { by: "words"; digest: string } | { by: "key" } | { by: "nothing" };
/** `until`: what opens the account as long as its upgrade is not confirmed, beside what will. */
export interface OpensRow { addr: string; label: string; state: KindState; opens: Opens; until?: Opens }
/** `at`: when the words were made here, or entered (ms); 0 where the wallet did not note it. */
export interface KnownWords { digest: string; own: boolean; made: boolean; at: number; mark: Mark; count: number; first: string; last: string }

/** `maker`: what makes the key the network names for an upgraded account, null when the wallet does not make it or that
 *  was not read; an account that is not upgraded is opened by what its old key comes from (`origin`), and one with no old
 *  key here (`origin` null) by its maker in every state but "elsewhere". `until` stands while the old words or the old
 *  private key are still needed: the one time of the account list (markOf `keep`), the upgrade under way or less than
 *  OLD_WORDS_DEPTH deep by the wallet's headers at `at`. */
export function opensOf(a: Pick<PubAcct, "addr" | "label">, s: AccountKind, origin: Origin | null, maker: { phrase: string } | "key" | null, at?: { tip: number | null; h: number | null }): OpensRow {
  const old: Opens = origin && origin !== "own" ? { by: "words", digest: origin.phrase } : { by: "key" };
  const byMaker = (): Opens => (maker === null ? old : maker === "key" ? { by: "key" } : { by: "words", digest: maker.phrase });
  let opens: Opens;
  switch (s.state) {
    case "elsewhere": opens = { by: "nothing" }; break;
    case "confirmed": case "upgrading": case "newOnly": case "newForm": case "unnamed": opens = byMaker(); break;
    case "old": case "again": case "other": case "claimed": case "unread": opens = origin === null ? byMaker() : old; break; // MUTATE_OPENS_NO_OLD
    default: return noSuchCase(s);
  }
  const keep = (s.state === "upgrading" || s.state === "confirmed") && markOf(a.addr, s, at).keep !== null; // MUTATE_UNTIL_CONFIRMED
  return { addr: a.addr, label: a.label, state: s.state, opens, ...(keep && JSON.stringify(old) !== JSON.stringify(opens) ? { until: old } : {}) }; // MUTATE_OLD_WORDS_DONE
}

/** The words the wallet knows, its own first, then the newest: the first and the last word name them on screen. */
export function wordsKnown(keys: WalletKeys, ownDigest: string | null): KnownWords[] {
  return Object.entries(keys.phrases).sort(([a, p], [b, q]) => Number(b === ownDigest) - Number(a === ownDigest) || q.at - p.at).map(([digest, p]) => {
    const w = normalizeMnemonic(p.words).split(" ");
    return { digest, own: digest === ownDigest, made: p.made, at: p.at, mark: p.mark, count: w.length, first: w[0]!, last: w.at(-1)! }; // MUTATE_NO_TIME
  });
}

/** What the account list shows of an account: `word`, its upgrade under way or confirmed, or "old" for an account that
 *  is not upgraded once the network's switch is on (the next block at H or above, by the wallet's own headers), and
 *  `pq`, the ring round its picture and "Post-quantum", for a confirmed upgrade (the network's bound key at depth,
 *  proven by the wallet's own headers, accountkind.ts) and for an account at its key's own new-form address. A key this wallet holds is the address's only once the network
 *  names it there, so a waiting record, a key the list names but not yet confirmed, and an account with a new key only
 *  that the network names no key for get no ring. `keep`: the account's upgrade is under way or lies less than
 *  OLD_WORDS_DEPTH deep, so its old words or old private key are still needed; `depth`, how deep its record lies by the
 *  wallet's own headers, null while that is not known (under way, or no headers). Null when nothing old is to be kept. */
export interface AccountMark { addr: string; word: "upgrading" | "confirmed" | "old" | null; pq: boolean; keep: { depth: number | null } | null }
/** How deep an upgrade lies before the old words and the old private key of its account may go: a day of blocks. A record
 *  that deep is not taken back (design section 5), whatever "Confirmed" says. */
export const OLD_WORDS_DEPTH = 720;
/** `at`: the tip of the wallet's verified headers and H, null where not known; without it no account reads "old". */
export function markOf(addr: string, s: AccountKind, at?: { tip: number | null; h: number | null }): AccountMark {
  switch (s.state) {
    case "upgrading": return { addr, word: "upgrading", pq: false, keep: { depth: null } };
    case "confirmed": {
      const depth = at?.tip != null ? Math.max(0, at.tip - s.height + 1) : null;
      return { addr, word: "confirmed", pq: true, keep: depth !== null && depth >= OLD_WORDS_DEPTH ? null : { depth } }; // MUTATE_RING_NOT_CONFIRMED MUTATE_KEEP_DEPTH
    }
    case "old": case "again": return { addr, word: at && at.h !== null && at.tip !== null && at.tip + 1 >= at.h ? "old" : null, pq: false, keep: null }; // MUTATE_OLD_WORD
    // A new key from the start: the ring and "Post-quantum", no word and nothing old to keep.
    case "newForm": return { addr, word: null, pq: true, keep: null }; // MUTATE_NEW_FORM_RING
    case "newOnly": case "other": case "elsewhere": case "claimed": case "unnamed": case "unread": return { addr, word: null, pq: false, keep: null };
    default: return noSuchCase(s);
  }
}
