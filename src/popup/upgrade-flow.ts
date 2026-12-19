// The upgrade's page without its document: the steps, what each one knows, and what a click does (upgrade.ts draws it and
// binds the clicks). Every step is read from the wallet, never remembered by the page, so a closed tab, a lock or a worker
// that stopped is found where it stands. Design: cairn docs/Plans/97-evidence/upgrade-design.md, section 4.
import type { KnownWords, OpensRow, UpgradeRow } from "../core/upgradelist.js";
import type { PopupArgs, PopupMethod } from "../popup-methods.js";
import { lineOf } from "./sentences.js";

/** The worker's popup methods, as worker-call.ts reaches them. */
export type Call = <M extends PopupMethod>(method: M, ...args: PopupArgs<M>) => Promise<any>;
/** The steps in their order; "choose" comes before the words where the wallet's own were typed in at a restore; "opens"
 *  is the page of what opens what, reached at the end and from Settings. */
export type Step = "load" | "setup" | "locked" | "accounts" | "choose" | "words" | "enter" | "run" | "end" | "opens";
/** An account in a run: waiting for its turn, going, sent, or left with the code of its answer. `unclear`: perhaps sent. */
export type RunRow = { addr: string; label: string; at: "next" | "going" | "sent" | "unclear" | "not"; code?: string; asked?: number };
/** Whether an account may be ticked: it can be upgraded, also while a payment of its own may still wait (a warning). */
export const offered = (r: UpgradeRow): boolean => r.why === null || r.why === "payment"; // MUTATE_PAYMENT_TICK
export interface FlowState {
  step: Step;
  /** The accounts with what was read of them; `ticked` the ones the user wants upgraded. */
  rows: UpgradeRow[]; ticked: Set<string>; fee: number; least: number;
  /** The words of the upgrade: named by `digest`, the wallet's own already, shown once (`words`), entered and equal.
   *  `mine`: the user chose the wallet's own words, typed in at a restore, on the step "choose"; `fresh`: they are new
   *  words he asked for there (Wallet.newUpgradeWords); `sets`: the sets of 24 words he keeps once these are the wallet's. */
  digest: string | null; own: boolean; checked: boolean; words: string | null; mine: boolean; fresh: boolean; sets: number;
  /** What was wrong with the copy that was entered: the places that differ, or a sentence's name. */
  wrong: number[] | null; error: string | null; busy: boolean;
  /** The exact fee of each chosen account's record and their sum (Wallet.upgradeFees), read when the copy is asked for;
   *  `click` names it in the worker, which keeps the run's words and price with it. */
  sum: { each: { addr: string; fee: number }[]; total: number; click: string } | null;
  run: RunRow[];
  opens: { rows: OpensRow[]; words: KnownWords[] } | null;
}

export class UpgradeFlow {
  readonly s: FlowState = { step: "load", rows: [], ticked: new Set(), fee: 0, least: 0, digest: null, own: false, checked: false, words: null, mine: false, fresh: false, sets: 1, wrong: null, error: null, busy: false, sum: null, run: [], opens: null };
  /** `paint` draws the state; called after every change. */
  constructor(private readonly call: Call, private readonly paint: () => void, private readonly keep = false) {}

  private set(p: Partial<FlowState>): void { Object.assign(this.s, p); this.paint(); }
  /** Runs `f` with the page busy; a second click meanwhile does nothing. What it throws is the step's error. */
  private async busy(f: () => Promise<void>): Promise<void> {
    if (this.s.busy) return;
    this.set({ busy: true, error: null });
    try { await f(); }
    catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      if (/^locked$|wallet is locked/i.test(error)) this.toLocked(); else this.s.error = error;
    } finally { this.set({ busy: false }); }
  }
  /** A lock wipes the words from the page. */
  toLocked(): void { this.set({ step: "locked", words: null, wrong: null, error: null }); }

  start(): Promise<void> {
    return this.busy(async () => {
      const st = await this.call("status");
      if (!st?.hasVault) return this.set({ step: "setup" });
      if (!st.unlocked) return this.toLocked();
      await (this.keep ? this.openList() : this.readAccounts());
    });
  }
  unlock(password: string): Promise<void> {
    return this.busy(async () => { await this.call("unlock", password); await (this.keep ? this.openList() : this.readAccounts()); });
  }
  /** Reads every account; what can be upgraded is ticked, but for what the user has unticked before. */
  readAccounts(fee = this.s.fee): Promise<void> { return this.reread(fee); }
  private async reread(fee: number): Promise<void> {
    // A row with a payment that may still wait is unticked until the user ticks it there, and stays as he left it.
    const unticked = new Set(this.s.rows.filter((r) => r.why === null && !this.s.ticked.has(r.addr)).map((r) => r.addr)), r = await this.call("upgradeRows", fee || undefined);
    const was = new Set(this.s.rows.filter((r) => r.why === "payment" && this.s.ticked.has(r.addr)).map((r) => r.addr));
    const ticked = new Set<string>(r.rows.filter((x: UpgradeRow) => (x.why === null && !unticked.has(x.addr)) || (x.why === "payment" && was.has(x.addr))).map((x: UpgradeRow) => x.addr));
    this.set({ step: "accounts", rows: r.rows, fee: r.fee, least: r.least, checked: r.checked === true, ticked });
  }
  again(): Promise<void> { return this.busy(() => this.reread(this.s.fee)); }
  /** The price the network asked in the last run, agreed to: the accounts are read again against it. */
  withAsked(): Promise<void> { const asked = this.asked(); return asked === null ? Promise.resolve() : this.busy(() => this.reread(asked)); }
  /** The highest price an answer of the last run named, null when none did. */
  asked(): number | null { const l = this.s.run.map((r) => r.asked ?? 0); return Math.max(0, ...l) || null; }
  tick(addr: string): void {
    const row = this.s.rows.find((r) => r.addr === addr);
    if (!row || !offered(row)) return;
    if (!this.s.ticked.delete(addr)) this.s.ticked.add(addr);
    this.paint();
  }
  get chosen(): UpgradeRow[] { return this.s.rows.filter((r) => offered(r) && this.s.ticked.has(r.addr)); }

  /** From the accounts on: where the wallet's own words were typed in at a restore, the user chooses them or new ones
   *  first; words that were entered once are not asked for again, and the step with the exact sum comes next; new ones
   *  are shown, the wallet's own are shown against the password (upgrade.ts). Nothing is sent from here. No words are
   *  made while nothing is chosen. */
  toWords(): Promise<void> {
    return this.busy(async () => {
      if (!this.chosen.length) return;
      const w = await this.call("upgradeWords");
      this.set({ digest: w.digest, own: w.own, checked: w.checked, words: w.words, sets: w.sets ?? 1, mine: false, fresh: false, wrong: null });
      if (w.choose) return this.set({ step: "choose" }); // MUTATE_NO_CHOICE_PAGE
      await this.ownWords();
    });
  }
  private async ownWords(): Promise<void> {
    if (this.s.checked) return this.toSum(); // MUTATE_ASK_AGAIN
    this.set({ step: "words" });
  }
  /** The choice: the words typed in at the restore are his, and every record of the run says so (Wallet.upgradeFees). */
  keepTyped(): Promise<void> {
    return this.busy(async () => { if (this.s.step !== "choose") return; this.set({ mine: true }); await this.ownWords(); });
  }
  /** The choice: new words, made now, shown and asked for as any new words (Wallet.newUpgradeWords). */
  makeNew(): Promise<void> {
    return this.busy(async () => {
      if (this.s.step !== "choose") return;
      const w = await this.call("newUpgradeWords");
      this.set({ digest: w.digest, own: w.own, checked: w.checked, words: w.words, sets: w.sets ?? 1, mine: false, fresh: true, step: "words", wrong: null });
    });
  }
  /** The words were saved: they leave the page before the copy is asked for, beside the exact sum of the run. */
  saved(): Promise<void> {
    if (this.s.busy) return Promise.resolve();
    this.set({ words: null, wrong: null, error: null });
    return this.busy(() => this.toSum());
  }
  /** The step with the exact sum of the chosen accounts' records: the copy is asked there unless the words were entered. */
  private async toSum(): Promise<void> {
    const sum = await this.call("upgradeFees", this.s.digest ?? "", this.chosen.map((r) => r.addr), this.s.fee, ...(this.s.mine ? [true] : [])); // MUTATE_MINE_DROPPED
    this.set({ step: "enter", sum });
  }
  /** The click on the step with the sum when the words were entered before: the run. */
  go(): Promise<void> { return this.busy(async () => { if (this.s.checked && this.s.step === "enter") await this.runAll(); }); }
  /** The wallet's own words, shown against the password on the words' step (Wallet.showWords). */
  revealed(words: string): void { if (this.s.step === "words" && this.s.own) this.set({ words }); }
  /** The words once more, the same ones, from the method that made them. */
  showAgain(): Promise<void> {
    return this.busy(async () => { const w = await this.call(this.s.fresh ? "newUpgradeWords" : "upgradeWords"); this.set({ digest: w.digest, words: w.words, step: "words", wrong: null }); });
  }
  back(): void { this.set({ step: "accounts", words: null, wrong: null, error: null, sum: null }); }
  /** The copy, compared as a whole; equal, the run begins at once: this is the one approval. */
  enter(typed: string): Promise<void> {
    return this.busy(async () => {
      if (!this.s.digest) return;
      const r = await this.call("checkWords", this.s.digest, typed);
      if (!r.ok) return this.set({ wrong: r.wrong ?? [] });
      this.set({ checked: true, wrong: null });
      await this.runAll();
    });
  }
  /** One after the other, each tick the network's answer. A refusal of one account does not stop the others; the
   *  wallet's answer that it has something else now than the screen showed does: the accounts are read again. Each
   *  call names the sum the screen showed, nothing more: the words and the price are the worker's (Wallet.upgradeAccount). */
  private async runAll(): Promise<void> {
    const run: RunRow[] = this.chosen.map((r) => ({ addr: r.addr, label: r.label, at: "next" })), click = this.s.sum?.click ?? "";
    this.set({ step: "run", run });
    for (const row of run) {
      row.at = "going"; this.paint();
      const r = await this.call("upgradeAccount", row.addr, click).catch((e: unknown) => ({ ok: false, code: /locked/i.test(String((e as Error)?.message ?? e)) ? "WALLET_LOCKED" : "NO_ANSWER" }));
      // "Nothing was sent" only while no record of this run went out, or may have.
      if (r.code === "UPGRADE_CHANGED") { const out = run.some((x) => x.at === "sent" || x.at === "unclear"); await this.reread(this.s.fee); this.s.error = lineOf(out ? "CHANGED_LATER" : "CHANGED"); return; } // MUTATE_CHANGED_NOTHING
      // A record a server holds already (SUBMIT_DUPLICATE) is kept as sent by the wallet, and reads so.
      row.at = r.ok || r.code === "SUBMIT_DUPLICATE" ? "sent" : r.code === "SUBMIT_MAYBE_INFLIGHT" || r.code === "NO_ANSWER" ? "unclear" : "not"; // MUTATE_SAYS_SENT MUTATE_DUP_NOT_SENT
      if (!r.ok) row.code = r.reason ?? r.code;
      if (r.askedFee) row.asked = r.askedFee;
      this.paint();
      if (row.code === "WALLET_LOCKED") break;
    }
    this.set({ step: "end" });
  }

  openList(): Promise<void> { return this.call("opensWhat").then((opens) => this.set({ step: "opens", opens })); }
  toOpens(): Promise<void> { return this.busy(() => this.openList()); }
  /** The states again, quietly, while the list is on the screen; not while `keep` says the screen holds what a redraw
   *  would take away (upgrade.ts), asked again once the answers are in. */
  async refresh(keep: () => boolean = () => false): Promise<void> {
    if (this.s.step !== "opens" || this.s.busy || keep()) return;
    await this.call("upgradeRows").catch(() => null);
    const opens = await this.call("opensWhat").catch(() => null);
    if (opens && (this.s.step as Step) === "opens" && !keep()) this.set({ opens });
  }
}
