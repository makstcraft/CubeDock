// Pre-generation picture: a square grid of chunks seen from above, filling outward from the
// centre in the order Chunky really works. Only regions that are certainly finished are filled
// (see gridPlan.ts); a region Chunky has started shows faint. The glowing square is the chunk
// Chunky last reported. Large worlds group several chunks per square. The same facts are in the
// text summary for screen readers. With reduced motion there is no fade or pulse.
import { useEffect, useMemo, useRef } from "react";
import { regionPlan, regionStates, type RegionState } from "./gridPlan";

const MAX_CELLS = 128;

export function PregenGrid({ cx, cz, radius, shape, processed, finished, current, live, summary }: {
  cx: number; cz: number; radius: number; shape: string; processed: number; finished: boolean;
  current: [number, number] | null; live: boolean; summary: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const plan = useMemo(() => regionPlan(cx, cz, radius), [cx, cz, radius]);
  const states = useMemo(() => regionStates(plan, processed, finished), [plan, processed, finished]);
  const seen = useRef<Map<number, number>>(new Map()); // cell index -> time it became done

  const g = Math.max(1, Math.ceil(plan.d / MAX_CELLS));
  const n = Math.ceil(plan.d / g);

  useEffect(() => {
    const cv = ref.current; if (!cv) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const css = getComputedStyle(cv);
    const col = (v: string, f: string) => css.getPropertyValue(v).trim() || f;
    const accent = col("--accent", "#d9823b"), empty = col("--raised", "#2a2a2a"), line = col("--text-3", "#888");
    const rc = (r: number) => r * (radius / 16) * (radius / 16);
    const inShape = (i: number, j: number) => {
      if (shape !== "circle") return true;
      const dx = (i + 0.5) * g - plan.d / 2, dz = (j + 0.5) * g - plan.d / 2;
      return dx * dx + dz * dz <= rc(1) + g * g;
    };
    const cellState = (i: number, j: number): RegionState => {
      const x0 = plan.minX + i * g, z0 = plan.minZ + j * g;
      const x1 = Math.min(x0 + g - 1, plan.minX + plan.d - 1), z1 = Math.min(z0 + g - 1, plan.minZ + plan.d - 1);
      let all = true, any = false;
      for (let rx = x0 >> 5; rx <= x1 >> 5; rx++) for (let rz = z0 >> 5; rz <= z1 >> 5; rz++) {
        const s = states.get(`${rx},${rz}`) ?? "todo";
        if (s !== "done") all = false;
        if (s !== "todo") any = true;
      }
      return all ? "done" : any ? "partly" : "todo";
    };
    const cells: RegionState[] = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) cells.push(inShape(i, j) ? cellState(i, j) : "todo");
    const now = performance.now();
    const first = seen.current.size === 0; // already-finished parts appear at once, only new ones fade in
    cells.forEach((s, k) => { if (s === "done" && !seen.current.has(k)) seen.current.set(k, first || reduce ? 0 : now); });
    const cur = current ? [Math.floor((current[0] - plan.minX) / g), Math.floor((current[1] - plan.minZ) / g)] : null;

    let raf = 0;
    const draw = () => {
      const w = cv.clientWidth; const dpr = window.devicePixelRatio || 1;
      if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(w * dpr); }
      const ctx = cv.getContext("2d"); if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, w);
      const s = w / n, gap = s > 4 ? 1 : 0;
      const t = performance.now();
      let fading = false;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        if (!inShape(i, j)) continue;
        const k = j * n + i, st = cells[k];
        const x = i * s, y = j * s;
        ctx.globalAlpha = 1; ctx.fillStyle = empty; ctx.fillRect(x, y, s - gap, s - gap);
        if (st === "done") {
          const born = seen.current.get(k) ?? 0;
          const a = born === 0 ? 1 : Math.min(1, (t - born) / 600);
          if (a < 1) fading = true;
          ctx.globalAlpha = a; ctx.fillStyle = accent; ctx.fillRect(x, y, s - gap, s - gap);
        } else if (st === "partly") { ctx.globalAlpha = 0.35; ctx.fillStyle = accent; ctx.fillRect(x, y, s - gap, s - gap); }
      }
      ctx.globalAlpha = 1;
      if (cur && cur[0] >= 0 && cur[1] >= 0 && cur[0] < n && cur[1] < n && !finished) {
        const pulse = live && !reduce ? 0.5 + 0.5 * Math.sin(t / 300) : 1;
        const x = cur[0] * s, y = cur[1] * s, m = Math.max(s, 6);
        ctx.shadowColor = accent; ctx.shadowBlur = 8 + 8 * pulse;
        ctx.strokeStyle = line; ctx.lineWidth = 2;
        ctx.strokeRect(x + s / 2 - m / 2, y + s / 2 - m / 2, m, m);
        ctx.shadowBlur = 0;
        if (live && !reduce) fading = true;
      }
      if (fading) raf = requestAnimationFrame(draw);
    };
    draw();
    const ro = new ResizeObserver(() => { cancelAnimationFrame(raf); draw(); });
    ro.observe(cv);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [plan, states, n, g, shape, radius, current, live, finished]);

  return (
    <figure className="pg-grid">
      <canvas ref={ref} role="img" aria-label={summary} />
      <figcaption className="pg-gkey small muted" aria-hidden>
        <span><i className="sw done" />Done</span><span><i className="sw partly" />Being generated</span><span><i className="sw todo" />Not yet</span>
        {g > 1 && <span>1 square = {g}×{g} chunks</span>}
      </figcaption>
    </figure>
  );
}
