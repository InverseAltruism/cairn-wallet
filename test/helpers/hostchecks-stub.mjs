// The per-host check record of rule H (src/core/hostcheck.ts) on a synthetic SpvSource, for the name verdicts' tests
// (the live source's record and the verdict together: test/namespv-ruleh.test.mjs (2)). `checkState` answers
// `states[origin] ?? null`; `checkHosts` records each call and, after `delayMs`, sets each asked host to
// `{ on: height }`, or to `scripted[origin]` when given (an `{ off }`).
export function withHostChecks(src, states = {}, { delayMs = 0, scripted = {} } = {}) {
  const now = { ...states };
  const calls = [];
  return {
    ...src,
    calls,
    states: now,
    checkState: (h) => now[h.origin] ?? null,
    checkHosts(hosts, height) {
      calls.push({ origins: hosts.map((h) => h.origin), height });
      return new Promise((resolve) => setTimeout(() => {
        for (const h of hosts) now[h.origin] = scripted[h.origin] ?? { on: height };
        resolve();
      }, delayMs));
    },
  };
}
