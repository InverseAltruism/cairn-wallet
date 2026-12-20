// Which secret bytes were zeroed while a call ran: a spy on Uint8Array.prototype.fill keeps a copy of what each array
// held when it was filled with 0. Arrays are zeroed with fill(0) throughout src/core and the noble libraries.
/** Runs `run`; `out` its answer, `times(bytes)` how many arrays holding exactly `bytes` were zeroed meanwhile. */
export async function zeroedWhile(run) {
  const fill = Uint8Array.prototype.fill, seen = [];
  Uint8Array.prototype.fill = function (v, ...rest) {
    if (v === 0 && rest.length === 0) seen.push(Uint8Array.from(this));
    return fill.call(this, v, ...rest);
  };
  try {
    const out = await run();
    return { out, times: (b) => seen.filter((s) => s.length === b.length && s.every((x, i) => x === b[i])).length };
  } finally { Uint8Array.prototype.fill = fill; }
}
