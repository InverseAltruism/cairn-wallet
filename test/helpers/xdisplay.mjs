// A virtual X display (Xvfb) for an in-Chrome test that needs real window focus: headless Chromium gives pages no blur
// or focus when another window covers theirs. Xvfb picks a free display itself (-displayfd) and listens on no TCP port.
// Returns { display, stop } or null when there is no Xvfb, so the caller can skip with a reason.
import { spawn, spawnSync } from "node:child_process";

export async function startXvfb() {
  if (spawnSync("Xvfb", ["-help"], { stdio: "ignore" }).error) return null;
  const x = spawn("Xvfb", ["-displayfd", "3", "-nolisten", "tcp", "-screen", "0", "1600x1000x24"], { stdio: ["ignore", "ignore", "pipe", "pipe"] });
  let err = "";
  x.stderr.on("data", (d) => { err += d; });
  const n = await new Promise((resolve, reject) => {
    let out = "";
    x.stdio[3].on("data", (d) => { out += d; if (out.includes("\n")) resolve(out.trim()); });
    x.on("exit", (code) => reject(new Error(`Xvfb exited (${code}) before it named a display: ${err.slice(-300)}`)));
    setTimeout(() => reject(new Error("Xvfb named no display in 10 s")), 10_000).unref();
  });
  const stop = () => new Promise((resolve) => { if (x.exitCode !== null) return resolve(); x.once("exit", () => resolve()); x.kill("SIGTERM"); });
  return { display: `:${n}`, stop };
}
