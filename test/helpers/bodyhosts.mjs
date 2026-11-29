// A synthetic SpvSource with two body hosts, for the fill and name tests of MD1 (a body whose record's scriptSig was
// altered is taken from the next host): `first` and `second` are sources over the same headers (test/_spvrig.ts
// source(), or any with blockAt), and blockFromHosts runs the bind's `take` on the first's body, then on the second's,
// as the live source's host loop does (test/spv-body-hosts.test.mjs runs the live one). `asked` counts each host's
// block reads.
export function twoBodyHosts(first, second) {
  const asked = { first: 0, second: 0 };
  return {
    ...first,
    asked,
    async blockAt(h) { asked.first++; return first.blockAt(h); },
    async blockFromHosts(h, take) {
      asked.first++;
      const a = await take(await first.blockAt(h));
      if (a.pass) return a.result;
      asked.second++;
      const b = await take(await second.blockAt(h));
      return b.pass ? b.result : a.result;
    },
  };
}
