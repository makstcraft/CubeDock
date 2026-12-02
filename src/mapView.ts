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

// ---------- players ---------------------------------------------------------------------------

export const DIM_ID = { overworld: "minecraft:overworld", nether: "minecraft:the_nether", end: "minecraft:the_end" } as const;
/** An online position older than this is labelled "may be out of date". */
export const STALE_MS = 15_000;

export interface PlayerMark {
  key: string; name: string; online: boolean; stale: boolean;
  x: number | null; y: number | null; z: number | null;
  /** Online: when the server reported it (ms). Offline: last seen (s) and where that date comes from. */
  atMs: number | null; lastSeen: number | null; lastSeenSource: "app" | "file" | null;
  /** Dimension id the player is in, or null if not reported. */
  dim: string | null;
}

interface LiveIn { name: string; pos: [number, number, number] | null; dim: string | null; atMs: number }
interface OffIn { uuid: string; name: string | null; pos: [number, number, number] | null; dim: string | null; lastSeen: number | null; lastSeenSource: "app" | "file" }

/** Everyone, online first. Positions not reported yet stay null (shown as "position not known yet"). */
export function playerMarks(online: LiveIn[], offline: OffIn[], now: number): PlayerMark[] {
  const on: PlayerMark[] = online.map((p) => ({
    key: "on:" + p.name, name: p.name, online: true, stale: !p.atMs || now - p.atMs > STALE_MS,
    x: p.pos ? Math.floor(p.pos[0]) : null, y: p.pos ? Math.floor(p.pos[1]) : null, z: p.pos ? Math.floor(p.pos[2]) : null,
    atMs: p.atMs || null, lastSeen: null, lastSeenSource: null, dim: p.dim,
  }));
  const off: PlayerMark[] = offline.map((p) => ({
    key: "off:" + p.uuid, name: p.name ?? `Unknown player (${p.uuid.slice(0, 8)})`, online: false, stale: false,
    x: p.pos ? Math.floor(p.pos[0]) : null, y: p.pos ? Math.floor(p.pos[1]) : null, z: p.pos ? Math.floor(p.pos[2]) : null,
    atMs: null, lastSeen: p.lastSeen, lastSeenSource: p.lastSeenSource, dim: p.dim,
  }));
  return [...on.sort((a, b) => a.name.localeCompare(b.name)), ...off];
}

/** Marks that can be drawn in this dimension (known position, same dimension). */
export const marksIn = (marks: PlayerMark[], dim: keyof typeof DIM_ID) => marks.filter((m) => m.x !== null && m.z !== null && m.dim === DIM_ID[dim]);

/** "2 min ago", "3 h ago", "5 days ago" from milliseconds. */
/** "2 hours ago" style, for the player panel. */
export function agoLong(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  const p = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"} ago`;
  if (s < 60) return "just now";
  if (s < 3600) return p(Math.round(s / 60), "minute");
  if (s < 86400) return p(Math.round(s / 3600), "hour");
  if (s < 86400 * 60) return p(Math.round(s / 86400), "day");
  return p(Math.round(s / (86400 * 30)), "month");
}

export function ago(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

// ---------- inventories (view only) -----------------------------------------------------------

interface Slot { slot: string; id: string; count: number; hasExtraData: boolean }

/** "minecraft:diamond_sword" → "Diamond sword"; modded ids keep their namespace in brackets. */
export function itemLabel(id: string) {
  const [ns, name] = id.includes(":") ? id.split(":", 2) : ["minecraft", id];
  const words = name.replace(/_/g, " ");
  const nice = words.charAt(0).toUpperCase() + words.slice(1);
  return ns === "minecraft" ? nice : `${nice} (${ns})`;
}

const ARMOUR: [string, string, string][] = [["head", "103", "Head"], ["chest", "102", "Chest"], ["legs", "101", "Legs"], ["feet", "100", "Feet"], ["offhand", "-106", "Off hand"]];

/** Split a saved player into what the panel shows. Works for old (numbered slots) and new
 *  (1.21.5+ `equipment`) files. Nothing is dropped: unexpected slots go to `other`. */
export function sortInventory(inventory: Slot[], equipment: Slot[]) {
  const bySlot = new Map(inventory.map((i) => [i.slot, i]));
  const eq = new Map(equipment.map((i) => [i.slot, i]));
  const gear = ARMOUR.map(([key, num, label]) => ({ label, item: eq.get(key) ?? bySlot.get(num) ?? null }));
  const grid = (from: number, n: number) => Array.from({ length: n }, (_, k) => bySlot.get(String(from + k)) ?? null);
  const used = new Set([...ARMOUR.map((a) => a[1]), ...Array.from({ length: 36 }, (_, k) => String(k))]);
  const usedEq = new Set(ARMOUR.map((a) => a[0]));
  const other = [...inventory.filter((i) => !used.has(i.slot)), ...equipment.filter((i) => !usedEq.has(i.slot))];
  return { gear, hotbar: grid(0, 9), main: grid(9, 27), other };
}
export const enderGrid = (items: Slot[]) => { const m = new Map(items.map((i) => [i.slot, i])); return Array.from({ length: 27 }, (_, k) => m.get(String(k)) ?? null); };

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
