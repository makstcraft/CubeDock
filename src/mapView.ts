// World map view maths and pins (Phase 3F). Pure functions so they can be tested.

/** Screen pixels per block. */
export const ZOOMS = [0.125, 0.25, 0.5, 1, 2, 4, 8] as const;
export const REGION = 512;

export interface View { cx: number; cz: number; zoom: number } // centre in blocks, index into ZOOMS

export const scaleOf = (v: View) => ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, v.zoom))];

/** Screen point (relative to the viewport's top-left) → block coordinates. */
export function toWorld(v: View, w: number, h: number, sx: number, sy: number) {
  const s = scaleOf(v);
  return { x: Math.floor(v.cx + (sx - w / 2) / s), z: Math.floor(v.cz + (sy - h / 2) / s) };
}

/** Block coordinates → screen point. */
export function toScreen(v: View, w: number, h: number, x: number, z: number) {
  const s = scaleOf(v);
  return { sx: (x - v.cx) * s + w / 2, sy: (z - v.cz) * s + h / 2 };
}

/** Zoom by `step` levels, keeping the block under screen point (sx, sy) in place. */
export function zoomAt(v: View, w: number, h: number, step: number, sx = w / 2, sy = h / 2): View {
  const zoom = Math.max(0, Math.min(ZOOMS.length - 1, v.zoom + step));
  if (zoom === v.zoom) return v;
  const s0 = scaleOf(v), s1 = ZOOMS[zoom];
  const wx = v.cx + (sx - w / 2) / s0, wz = v.cz + (sy - h / 2) / s0;
  return { zoom, cx: wx - (sx - w / 2) / s1, cz: wz - (sy - h / 2) / s1 };
}

/** Region coordinates (r.X.Z) that overlap the viewport, nearest the centre first. */
export function visibleRegions(v: View, w: number, h: number): [number, number][] {
  const s = scaleOf(v);
  const x0 = Math.floor((v.cx - w / 2 / s) / REGION), x1 = Math.floor((v.cx + w / 2 / s) / REGION);
  const z0 = Math.floor((v.cz - h / 2 / s) / REGION), z1 = Math.floor((v.cz + h / 2 / s) / REGION);
  const out: [number, number][] = [];
  for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) out.push([x, z]);
  const rc = [v.cx / REGION - 0.5, v.cz / REGION - 0.5];
  return out.sort((a, b) => Math.hypot(a[0] - rc[0], a[1] - rc[1]) - Math.hypot(b[0] - rc[0], b[1] - rc[1]));
}

/** Accept "100, -200", "100 -200", "x 100 z -200" and the like. Returns null if not two numbers. */
export function parseCoords(text: string): { x: number; z: number } | null {
  const n = text.match(/-?\d+(?:\.\d+)?/g);
  if (!n || n.length < 2 || n.length > 3) return null;
  // Three numbers are X Y Z (as Minecraft's F3 screen shows them): use X and Z.
  const [x, z] = n.length === 3 ? [n[0], n[2]] : [n[0], n[1]];
  const xi = Math.floor(Number(x)), zi = Math.floor(Number(z));
  if (!Number.isFinite(xi) || !Number.isFinite(zi) || Math.abs(xi) > 30_000_000 || Math.abs(zi) > 30_000_000) return null;
  return { x: xi, z: zi };
}

// ---------- pins (stored on this PC only) -------------------------------------------------------

export interface Pin { id: string; name: string; x: number; z: number }
const key = (server: string, world: string, dim: string) => `si.mappins.v1.${server}.${world}.${dim}`;

export function loadPins(server: string, world: string, dim: string): Pin[] {
  try {
    const v = JSON.parse(localStorage.getItem(key(server, world, dim)) ?? "[]");
    return Array.isArray(v) ? v.filter((p) => p && typeof p.name === "string" && Number.isFinite(p.x) && Number.isFinite(p.z)).slice(0, 500) : [];
  } catch { return []; }
}
export function savePins(server: string, world: string, dim: string, pins: Pin[]): boolean {
  try { localStorage.setItem(key(server, world, dim), JSON.stringify(pins)); return true; } catch { return false; }
}
export const cleanPinName = (s: string) => [...s].filter((c) => c.charCodeAt(0) >= 32).join("").trim().slice(0, 40);
