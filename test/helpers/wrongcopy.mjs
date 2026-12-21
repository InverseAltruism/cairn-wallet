// A wrong copy of a recovery phrase: its first two neighbouring words that differ, swapped, and their places from 1. Two
// neighbours of random words are the same word once in 2,048 phrases, and swapped they are the right copy.
export function swappedCopy(words) {
  const l = words.split(" "), i = l.findIndex((w, n) => n + 1 < l.length && w !== l[n + 1]);
  if (i < 0) throw new Error("every word of the phrase is the same: no two to swap");
  return { copy: [...l.slice(0, i), l[i + 1], l[i], ...l.slice(i + 2)].join(" "), places: [i + 1, i + 2] };
}
