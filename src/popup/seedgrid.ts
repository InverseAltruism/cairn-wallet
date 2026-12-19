// A recovery phrase as a numbered grid, for every page that shows one.
import { escapeHtml } from "./clearsign.js";

export const seedGridHtml = (mnemonic: string): string =>
  mnemonic.split(" ").map((w, i) => `<span class="seed-word"><span class="seed-n">${i + 1}</span>${escapeHtml(w)}</span>`).join("");
