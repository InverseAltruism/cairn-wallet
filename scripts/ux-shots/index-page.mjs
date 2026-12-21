// What the walk took, in the order it took it, and the two files written beside the pictures: index.html (each flow a
// section, each state a row with its pictures side by side and how it was reached; it loads only its own files) and
// motion.json (per strip, the frames with their times and the animations the page held after the trigger) and
// states.json (every state with how it was reached, and the states not reached with why), for comparing two runs.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { MODES } from "./shooter.mjs";

export class Record {
  flows = new Map();
  /** A state that cannot be reached with a fixture: listed with its reason, not dropped. */
  unreached = [];
  /** What the measure found at each picture of a walk at a phone's width (shooter.mjs `measure`). */
  faults = [];
  row(flow, state, how) {
    if (!this.flows.has(flow)) this.flows.set(flow, new Map());
    const f = this.flows.get(flow);
    if (!f.has(state)) f.set(state, { how, shots: {}, motion: {} });
    return f.get(state);
  }
  shot(flow, state, how, theme, file) { this.row(flow, state, how).shots[theme] = file; }
  motion(flow, state, how, theme, frames, animations) { this.row(flow, state, how).motion[theme] = { frames, animations }; }
  fault(flow, state, theme, width, faults) { this.faults.push({ flow, state, theme, width, faults }); }
  skip(flow, state, why) { if (!this.unreached.some((u) => u.flow === flow && u.state === state)) this.unreached.push({ flow, state, why }); }

  /** Pictures per flow. */
  counts() {
    return [...this.flows].map(([flow, states]) => {
      let n = 0;
      for (const s of states.values()) n += Object.keys(s.shots).length + Object.values(s.motion).reduce((m, x) => m + x.frames.length, 0);
      return { flow, states: states.size, pictures: n };
    });
  }

  write(out) {
    const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const img = (f) => (f ? `<a href="${esc(f)}"><img loading="lazy" src="${esc(f)}" alt="${esc(f)}"></a>` : `<span class="none">none</span>`);
    const sections = [...this.flows].map(([flow, states]) => {
      const rows = [...states].map(([state, r]) => {
        const strips = Object.entries(r.motion).map(([theme, m]) => `<div class="strip"><b>${esc(theme)}, frames at ${m.frames.map((x) => x.ms).join(", ")} ms</b>${m.frames.map((x) => img(x.file)).join("")}</div>`).join("");
        return `<tr id="${esc(flow)}-${esc(state)}"><th>${esc(state)}<p>${esc(r.how)}</p></th>${MODES.map((m) => `<td>${img(r.shots[m.name])}</td>`).join("")}</tr>${strips ? `<tr><td colspan="${MODES.length + 1}">${strips}</td></tr>` : ""}`;
      }).join("\n");
      return `<section id="${esc(flow)}"><h2>${esc(flow)}</h2><table><tr><th>state, and how it was reached</th>${MODES.map((m) => `<th>${esc(m.name)}${m.reduced ? " (system theme, reduced motion)" : " (the wallet's setting)"}</th>`).join("")}</tr>\n${rows}</table></section>`;
    }).join("\n");
    const toc = [...this.flows.keys()].map((f) => `<a href="#${esc(f)}">${esc(f)}</a>`).join(" ");
    const missing = this.unreached.length ? `<section id="not-reached"><h2>Not reached</h2><table>${this.unreached.map((u) => `<tr><th>${esc(u.flow)}/${esc(u.state)}</th><td>${esc(u.why)}</td></tr>`).join("")}</table></section>` : "";
    writeFileSync(join(out, "index.html"), `<!doctype html><meta charset="utf-8"><title>Cairn Wallet screens</title>
<style>body{font:14px system-ui,sans-serif;margin:16px;background:#f4f4f4;color:#111}table{border-collapse:collapse}th,td{vertical-align:top;padding:6px;border-top:1px solid #ccc;text-align:left}th{width:220px;font-weight:600}th p{font-weight:400;color:#444;margin:4px 0 0}img{max-width:380px;max-height:640px;border:1px solid #bbb;display:block}.strip{display:flex;gap:4px;align-items:flex-start;flex-wrap:wrap;margin:4px 0}.strip b{width:100%;font-weight:400}.strip img{max-width:180px}.none{color:#888}nav{position:sticky;top:0;background:#f4f4f4;padding:6px 0}nav a{margin-right:8px}</style>
<h1>Cairn Wallet screens</h1><nav>${toc} <a href="#not-reached">not reached</a></nav>
${sections}
${missing}
`);
    const motion = [];
    for (const [flow, states] of this.flows) for (const [state, r] of states) for (const [theme, m] of Object.entries(r.motion)) motion.push({ flow, state, theme, frames: m.frames, animations: m.animations });
    writeFileSync(join(out, "motion.json"), JSON.stringify(motion, null, 1) + "\n");
    const states = [...this.flows].flatMap(([flow, st]) => [...st].map(([state, r]) => ({ flow, state, how: r.how, themes: Object.keys(r.shots), strips: Object.keys(r.motion) })));
    writeFileSync(join(out, "states.json"), JSON.stringify({ states, unreached: this.unreached }, null, 1) + "\n");
    if (this.faults.length) writeFileSync(join(out, "faults.json"), JSON.stringify(this.faults, null, 1) + "\n");
  }
}
