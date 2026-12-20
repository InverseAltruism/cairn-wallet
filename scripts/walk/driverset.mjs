// The walk's driver functions by name: drivers.mjs and every drivers-<part>.mjs beside it, so each part of the walk keeps
// its drivers in a file of its own and a row names its driver by name alone. A name two files define differently is
// refused (test/walk-rows.test.mjs).
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** The files that hold drivers. */
export const DRIVER_FILE = /^drivers(?:-[a-z0-9]+)?\.mjs$/;
const HERE = dirname(fileURLToPath(import.meta.url));

/** Every function the driver files of `dir` export, by name. */
export async function loadDrivers(dir = HERE) {
  const out = {}, from = {};
  for (const f of readdirSync(dir).filter((x) => DRIVER_FILE.test(x)).sort()) {
    for (const [name, v] of Object.entries(await import(pathToFileURL(join(dir, f)).href))) {
      if (typeof v !== "function") continue;
      if (name in out && out[name] !== v) throw new Error(`walk: ${name} is defined in both ${from[name]} and ${f}`);
      out[name] = v;
      from[name] = f;
    }
  }
  return out;
}
