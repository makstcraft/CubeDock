// Customisable layouts for Home and each server's Overview (Phase 3D).
// Pure functions + small storage helpers, so the rules can be tested without React:
// - unknown or removed sections are dropped, new ones are added at their default place;
// - "locked" sections (ones that can carry errors or safety warnings) can never be hidden;
// - layouts are saved per screen (and per server for Overview) and survive app restarts.

export type Size = "full" | "half";
export interface Slot { id: string; hidden: boolean; size: Size }
export interface SectionDef { id: string; label: string; locked?: boolean; defaultSize?: Size; defaultHidden?: boolean }
export type Density = "comfortable" | "compact";

export function defaults(defs: SectionDef[]): Slot[] {
  return defs.map((d) => ({ id: d.id, hidden: !d.locked && !!d.defaultHidden, size: d.defaultSize ?? "full" }));
}

/** Make a saved layout safe to use with the current list of sections. */
export function normalise(saved: unknown, defs: SectionDef[]): Slot[] {
  const known = new Map(defs.map((d) => [d.id, d]));
  const out: Slot[] = [];
  const seen = new Set<string>();
  if (Array.isArray(saved)) {
    for (const x of saved) {
      if (!x || typeof x !== "object") continue;
      const id = (x as Slot).id;
      const d = typeof id === "string" ? known.get(id) : undefined;
      if (!d || seen.has(id)) continue;
      seen.add(id);
      const size: Size = (x as Slot).size === "half" ? "half" : "full";
      out.push({ id, size, hidden: !d.locked && (x as Slot).hidden === true });
    }
  }
  // Sections added in a newer version go back to their default position.
  defs.forEach((d, i) => {
    if (seen.has(d.id)) return;
    const slot = defaults([d])[0];
    out.splice(Math.min(i, out.length), 0, slot);
  });
  return out;
}

export function move<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= list.length) return list;
  const t = Math.max(0, Math.min(list.length - 1, to));
  const next = list.slice();
  const [x] = next.splice(from, 1);
  next.splice(t, 0, x);
  return next;
}

export function setHidden(list: Slot[], id: string, hidden: boolean, defs: SectionDef[]): Slot[] {
  const locked = defs.find((d) => d.id === id)?.locked;
  return list.map((s) => s.id === id ? { ...s, hidden: locked ? false : hidden } : s);
}

export function setSize(list: Slot[], id: string, size: Size): Slot[] {
  return list.map((s) => s.id === id ? { ...s, size } : s);
}

/** Server order on Home and in the rail: pinned first (in pin order), then the saved order, then new servers. */
export function orderServers<T extends { id: string }>(servers: T[], order: string[], pins: string[]): T[] {
  const rank = (id: string) => { const p = pins.indexOf(id); if (p >= 0) return p; const o = order.indexOf(id); return o >= 0 ? 1000 + o : 100000 + servers.findIndex((s) => s.id === id); };
  return servers.slice().sort((a, b) => rank(a.id) - rank(b.id));
}

// ---------- storage (WebView local storage, kept in the app's own data folder) ----------
const KEY = "si.layout.v1";
interface Store { home?: { slots: Slot[]; density: Density; order: string[]; pins: string[] }; overview?: Record<string, Slot[]> }

function read(): Store {
  try { const x = JSON.parse(localStorage.getItem(KEY) ?? "{}"); return x && typeof x === "object" ? x : {}; } catch { return {}; }
}
function write(s: Store) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage full or blocked: layout stays for this session */ } }

export function loadHome(defs: SectionDef[]) {
  const h = read().home;
  return {
    slots: normalise(h?.slots, defs),
    density: (h?.density === "compact" ? "compact" : "comfortable") as Density,
    order: Array.isArray(h?.order) ? h!.order.filter((x) => typeof x === "string") : [],
    pins: Array.isArray(h?.pins) ? h!.pins.filter((x) => typeof x === "string") : [],
  };
}
export function saveHome(v: { slots: Slot[]; density: Density; order: string[]; pins: string[] }) { const s = read(); s.home = v; write(s); }

export function loadOverview(serverId: string, defs: SectionDef[]): Slot[] { return normalise(read().overview?.[serverId], defs); }
export function saveOverview(serverId: string, slots: Slot[]) { const s = read(); s.overview = { ...s.overview, [serverId]: slots }; write(s); }
export function copyOverview(slots: Slot[], to: string[]) { const s = read(); s.overview = { ...s.overview }; for (const id of to) s.overview[id] = slots; write(s); }
