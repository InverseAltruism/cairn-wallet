// The wallet's Worker as the app ships it, with a second of its own counted beside it: once a minute, how many of the 60
// seconds came, and the longest wait between two. `Date` stands beside `performance` to see a clock that stood still.
import "../../src/phone/worker.js";

let n = 0, longest = 0, last = performance.now(), began = last, wall = Date.now();
console.log("MEASURE 1 the Worker runs");
setInterval(() => {
  const now = performance.now();
  longest = Math.max(longest, now - last); last = now; n++;
  if (n < 60) return;
  console.log(`MEASURE 1 ticks=${n} in_ms=${Math.round(now - began)} wall_ms=${Date.now() - wall} longest_ms=${Math.round(longest)}`);
  n = 0; longest = 0; began = now; wall = Date.now();
}, 1000);
