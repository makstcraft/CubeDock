// Live pre-generation graph. Plots only Chunky's own progress reports; nothing is smoothed or
// filled in. A line breaks wherever reports stop (pauses, restarts, the server being off), and
// those stretches are shaded and labelled "No data" so a gap is never mistaken for zero.
// Text sizes are real pixels (the drawing is sized to its box), so labels stay readable when
// the window is narrow. Every mark has a glyph and a word, not only a colour, and the same
// facts are available as text and as a table for screen readers and keyboard users.
import { useEffect, useRef, useState } from "react";
import { Explain, Seg } from "./ui";

export interface PgSample { t: number; pct: number; chunks: number; rate: number | null }
export interface PgMark { t: number; kind: string }

export const MARK_LABEL: Record<string, string> = { started: "Started", continued: "Resumed", paused: "Paused", stopped: "Server stopped", offline: "Server off", cancelled: "Cancelled", done: "Finished", failed: "Failed" };
const MARK_GLYPH: Record<string, string> = { started: "▶", continued: "▶", paused: "‖", stopped: "■", offline: "■", cancelled: "✕", done: "✓", failed: "▲" };
const BREAKS = new Set(["paused", "stopped", "offline", "cancelled", "failed", "done", "continued", "started"]);
export const dur = (s: number) => s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : s >= 60 ? `${Math.round(s / 60)} min` : `${Math.round(s)} s`;

/** Longest silence that still counts as one steady run of reports. */
export function maxGap(samples: PgSample[]): number {
  const dts = samples.slice(1).map((s, i) => s.t - samples[i].t).sort((a, b) => a - b);
  const typical = dts.length ? dts[Math.floor(dts.length / 2)] : 5;
  return Math.max(20, typical * 6);
}

/** Split reports into runs: a run ends at a long silence or at any state change. */
export function runs(samples: PgSample[], marks: PgMark[], key: "pct" | "rate"): PgSample[][] {
  const gap = maxGap(samples);
  const out: PgSample[][] = []; let cur: PgSample[] = [];
  samples.forEach((s, i) => {
    const prev = samples[i - 1];
    const brk = !prev || s.t - prev.t > gap || marks.some((m) => BREAKS.has(m.kind) && m.t > prev.t && m.t <= s.t);
    if (brk || s[key] == null) { if (cur.length) out.push(cur); cur = []; }
    if (s[key] != null) cur.push(s);
  });
  if (cur.length) out.push(cur);
  return out;
}

/** Stretches with no reports at all (silences longer than a normal gap), for shading. */
export function silences(samples: PgSample[], end: number | null): [number, number][] {
  const gap = maxGap(samples);
  const out: [number, number][] = [];
  samples.forEach((s, i) => { const prev = samples[i - 1]; if (prev && s.t - prev.t > gap) out.push([prev.t, s.t]); });
  const last = samples[samples.length - 1];
  if (last && end != null && end - last.t > gap) out.push([last.t, end]);
  return out;
}

/** Plain-language summary, the same facts the drawing shows. */
export function summarise(samples: PgSample[], marks: PgMark[], now: number, live: boolean): string {
  if (!samples.length) return "No progress reports yet.";
  const t0 = Math.min(samples[0].t, ...marks.map((m) => m.t));
  const last = samples[samples.length - 1];
  const rates = samples.map((s) => s.rate).filter((r): r is number => r != null);
  const avg = rates.length ? rates.reduce((a, b) => a + b, 0) / rates.length : null;
  const gaps = silences(samples, live ? now : null).length;
  const stale = live && now - last.t > maxGap(samples) ? ` No report for ${dur(now - last.t)}.` : "";
  return `${samples.length} progress reports over ${dur(Math.max(last.t, live ? now : last.t) - t0)}. Latest report: ${last.pct.toFixed(1)}% done, ${last.chunks.toLocaleString()} chunks, ${last.rate != null ? `${last.rate.toFixed(1)} chunks per second` : "speed not reported"}.${avg != null ? ` Average reported speed ${avg.toFixed(1)} chunks per second.` : ""} ${gaps ? `${gaps} stretch${gaps === 1 ? "" : "es"} with no data.` : "No stretches without data."}${stale}`;
}

function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(el); return () => ro.disconnect();
  }, []);
  return [ref, w];
}

export function PregenGraph({ samples, marks, now, live }: { samples: PgSample[]; marks: PgMark[]; now: number; live: boolean }) {
  const [view, setView] = useState<"rate" | "pct">("rate");
  const [box, W] = useWidth<HTMLDivElement>();
  if (!samples.length) return <p className="small muted">The graph appears after Chunky’s first progress report.</p>;
  const narrow = W < 480;
  const H = narrow ? 180 : 210, L = 48, R = 12, T = 22, B = 34;
  const t0 = Math.min(samples[0].t, ...marks.map((m) => m.t));
  const last = samples[samples.length - 1];
  const t1 = Math.max(live ? now : last.t, last.t, ...marks.map((m) => m.t), t0 + 10);
  const rates = samples.map((s) => s.rate).filter((r): r is number => r != null);
  const yMax = view === "pct" ? 100 : Math.max(1, ...rates) * 1.15;
  const x = (t: number) => L + ((t - t0) / (t1 - t0)) * (W - L - R);
  const y = (v: number) => T + (1 - v / yMax) * (H - T - B);
  const rs = runs(samples, marks, view);
  const gaps = silences(samples, live ? now : null);
  const fmtY = (v: number) => view === "pct" ? `${Math.round(v)}%` : v >= 100 ? Math.round(v).toString() : v.toFixed(0);
  const summary = summarise(samples, marks, now, live);
  const shownMarks = marks.filter((m) => MARK_LABEL[m.kind]);
  const recent = samples.slice(-12).reverse();
  return (
    <figure className="pg-graph" style={{ margin: 0 }}>
      <div className="spread wrap">
        <figcaption className="pg-cap"><b>{view === "rate" ? "Speed over time" : "Progress over time"}</b><span className="small muted"> · {view === "rate" ? "chunks per second" : "percent of the area done"}</span></figcaption>
        <Seg label="Graph shows" value={view} onChange={setView} options={[{ v: "rate", l: "Speed" }, { v: "pct", l: "Percent done" }]} />
      </div>
      <div ref={box} className="pg-plot">
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${view === "rate" ? "Generation speed in chunks per second" : "Percent complete"} over time. ${summary}`}>
          <defs><pattern id="pg-nodata" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="var(--line-strong)" strokeWidth="2" /></pattern></defs>
          {gaps.map(([a, b], i) => { const w = Math.max(2, x(b) - x(a)); return <g key={"g" + i}><rect x={x(a)} y={T} width={w} height={H - T - B} fill="url(#pg-nodata)" opacity=".55" />{w > 52 && <text x={x(a) + w / 2} y={T + 14} textAnchor="middle" className="pg-t">No data</text>}</g>; })}
          {[0, 0.5, 1].map((f) => <g key={f}><line x1={L} x2={W - R} y1={y(yMax * f)} y2={y(yMax * f)} stroke="var(--line)" strokeWidth="1" />
            <text x={L - 6} y={y(yMax * f) + 4} textAnchor="end" className="pg-t">{fmtY(yMax * f)}</text></g>)}
          {shownMarks.map((m, i) => <g key={"m" + i}><line x1={x(m.t)} x2={x(m.t)} y1={T} y2={H - B} stroke="var(--text-3)" strokeDasharray={m.kind === "done" || m.kind === "failed" || m.kind === "cancelled" ? "0" : "3 3"} strokeWidth="1" />
            <text x={x(m.t)} y={T - 6} textAnchor="middle" className="pg-t pg-glyph">{MARK_GLYPH[m.kind] ?? "•"}</text></g>)}
          {rs.map((r, i) => r.length === 1
            ? <circle key={i} cx={x(r[0].t)} cy={y(r[0][view] as number)} r="2.5" fill="var(--accent)" />
            : <polyline key={i} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" points={r.map((s) => `${x(s.t).toFixed(1)},${y(s[view] as number).toFixed(1)}`).join(" ")} />)}
          <text x={L} y={H - 10} className="pg-t">0</text>
          {!narrow && <text x={(L + W - R) / 2} y={H - 10} textAnchor="middle" className="pg-t">time since start</text>}
          <text x={W - R} y={H - 10} textAnchor="end" className="pg-t">{dur(t1 - t0)}{narrow ? " since start" : ""}</text>
        </svg>
      </div>
      <ul className="pg-legend" aria-label="Graph key">
        <li><span className="pg-key line" aria-hidden />{view === "rate" ? "Reported speed" : "Reported progress"}</li>
        <li><span className="pg-key nodata" aria-hidden />No data (paused, server off or no reports)</li>
        {shownMarks.map((m, i) => <li key={i}><span className="pg-glyph" aria-hidden>{MARK_GLYPH[m.kind] ?? "•"}</span>{MARK_LABEL[m.kind]} at {dur(m.t - t0)}</li>)}
      </ul>
      {/* The same summary is in the graph's label for screen readers. */}
      <Explain><p className="small muted pg-sum">{summary}</p></Explain>
      <details className="pg-table"><summary>Show the latest reports as a table</summary>
        <table className="t"><caption className="sr-only">Latest Chunky progress reports, newest first</caption>
          <thead><tr><th scope="col">Time since start</th><th scope="col" className="num">Done</th><th scope="col" className="num">Chunks</th><th scope="col" className="num">Speed</th></tr></thead>
          <tbody>{recent.map((s) => <tr key={s.t}><td>{dur(s.t - t0)}</td><td className="num">{s.pct.toFixed(1)}%</td><td className="num">{s.chunks.toLocaleString()}</td><td className="num">{s.rate != null ? `${s.rate.toFixed(1)}/s` : "Not reported"}</td></tr>)}</tbody>
        </table></details>
    </figure>
  );
}
