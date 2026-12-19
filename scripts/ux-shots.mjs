#!/usr/bin/env node
// The wallet's screens, every flow, in both themes, for review (dev only; scripts/ is not packed).
//   npm run build && node scripts/ux-shots.mjs
// Opens the packed build's pages (dist/) in headless Chromium, each behind the wallet's real worker running in this
// process (test/helpers/bgworker.mjs) over a fixture network served in this process (scripts/ux-shots/world.mjs), and
// walks every flow three times: the light and the dark theme as the wallet's own theme control stores them, and the
// system's theme under reduced motion. Writes `<flow>/<state>.<theme>.png`, strips of what moves
// (`<flow>/<state>.motion-<n>.<theme>.png`), index.html and motion.json to SHOTS_DIR (default: a folder under the OS
// temp directory). Fails on a page error, a console error, a failed request, an element id a page's script reads and
// its page lacks, an animation running under reduced motion, or any request that left the process.
// Needs playwright-core and a Chromium: PLAYWRIGHT_CORE and PLAYWRIGHT_CHROMIUM, as the in-Chrome tests.
import { register } from "tsx/esm/api";

register();
await import("./ux-shots/main.mjs");
