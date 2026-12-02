// Which parts of a pre-generation are certainly finished, from Chunky's own reports only.
// Chunky (pattern "region", its default, which CubeDock sets explicitly) hands out chunks one
// region (32×32 chunks) at a time, regions in square rings outward from the centre region.
// Its "Processed" count is chunks *finished* (in any order), and up to 64–1024 chunks are in
// flight at once (more with some performance mods). So a region counts as done only once the
// processed count has passed the region's end plus that safety margin. Nothing here guesses
// where inside a region the finished chunks are.
// Ported from the behaviour of Chunky's RegionChunkIterator and Selection (GPL-3.0, pop4959);
// this is an independent re-implementation of the visiting order, not copied code.

export const SAFETY_MARGIN = 1024;

export interface Region { rx: number; rz: number; total: number; start: number }
export interface Plan { minX: number; minZ: number; d: number; total: number; regions: Region[] }

/** Chunky's region visiting order for a square selection (circles use the same order). */
export function regionPlan(cx: number, cz: number, radius: number): Plan {
  const ccx = Math.trunc(cx) >> 4, ccz = Math.trunc(cz) >> 4;
  const r = Math.ceil(radius / 16);
  const d = 2 * r + 1;
  const minX = ccx - r, minZ = ccz - r, maxX = ccx + r, maxZ = ccz + r;
  const crx = ccx >> 5, crz = ccz >> 5, rr = Math.ceil(r / 32);
  const size = (x: number, z: number) => {
    const lx = Math.max(x << 5, minX), lz = Math.max(z << 5, minZ);
    const hx = Math.min((x << 5) + 31, maxX), hz = Math.min((z << 5) + 31, maxZ);
    return hx < lx || hz < lz ? 0 : (hx - lx + 1) * (hz - lz + 1);
  };
  let x = crx, z = crz, a = 0, span = 0, dn = 0, lf = 0, up = 0, rt = 0, more = true;
  const regions: Region[] = [];
  let start = 0;
  while (more) {
    const rx = x, rz = z;
    if (x === crx + a && z === crz + a) {
      a++; x++; z++;
      if (a > rr) more = false;
      span = 2 * a; dn = lf = up = rt = 0;
    }
    if (dn < span) { z--; dn++; } else if (lf < span) { x--; lf++; } else if (up < span) { z++; up++; } else if (rt < span) { x++; rt++; }
    const total = size(rx, rz);
    if (total > 0) { regions.push({ rx, rz, total, start }); start += total; }
  }
  return { minX, minZ, d, total: d * d, regions };
}

export type RegionState = "done" | "partly" | "todo";

/** State per region key "rx,rz". "partly" = handed out or finishing; never shown as done. */
export function regionStates(plan: Plan, processed: number, finished: boolean): Map<string, RegionState> {
  const safe = finished ? Infinity : processed - SAFETY_MARGIN;
  const m = new Map<string, RegionState>();
  for (const g of plan.regions) {
    const end = g.start + g.total;
    m.set(`${g.rx},${g.rz}`, end <= safe ? "done" : g.start < processed || (finished && g.total > 0) ? "partly" : "todo");
  }
  return m;
}
