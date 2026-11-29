// Seed prediction layer for the Map tab (Phase 3F stage 7). Everything drawn here is a
// prediction from the world seed (cubiomes); the UI labels it as such and leaves out what was
// found not to match the real game on this version.
import { useEffect, useMemo, useRef, useState } from "react";
import { apiSeed, errText, type MapDim, type SeedFound, type SeedInfo } from "../api";
import { REGION, scaleOf, toScreen, visibleRegions, type View } from "../mapView";
import { Note } from "./ui";

type Tile = { url: string; names: [number, string][] } | { error: string } | "loading";
/** Structures shown by default (the rest can be switched on). */
const DEFAULT_ON = ["village", "monument", "mansion", "pillager_outpost", "ancient_city", "trial_chambers", "fortress", "bastion_remnant", "end_city", "desert_pyramid", "jungle_temple", "swamp_hut", "igloo"];
const PARALLEL = 3;
/** Biome pictures are drawn only from this zoom (screen px per block) up: far out there are too many. */
export const SEED_MIN_SCALE = 0.25;

export interface SeedLayer {
  info: SeedInfo | null; err: string; usable: boolean; why: string | null;
  tiles: Record<string, Tile>; found: SeedFound[]; spawn: [number, number] | null; strongholds: [number, number][]; slime: [number, number][];
  kinds: Set<string>; setKinds: (k: Set<string>) => void;
  showSlime: boolean; setShowSlime: (b: boolean) => void;
  drawing: boolean;
}

export function useSeedLayer(id: string, dim: MapDim, view: View, w: number, h: number, on: boolean): SeedLayer {
  const [info, setInfo] = useState<SeedInfo | null>(null);
  const [err, setErr] = useState("");
  const [tiles, setTiles] = useState<Record<string, Tile>>({});
  const [found, setFound] = useState<SeedFound[]>([]);
  const [marks, setMarks] = useState<{ spawn: [number, number] | null; strongholds: [number, number][] }>({ spawn: null, strongholds: [] });
  const [slime, setSlime] = useState<[number, number][]>([]);
  const [kinds, setKinds] = useState<Set<string>>(new Set(DEFAULT_ON));
  const [showSlime, setShowSlime] = useState(false);
  const gen = useRef(0);
  const inflight = useRef(0);
  const urls = useRef<string[]>([]);

  useEffect(() => { if (on && !info) apiSeed.info(id).then(setInfo).catch((e) => setErr(errText(e))); }, [id, on, info]);
  useEffect(() => { gen.current++; inflight.current = 0; setTiles({}); setFound([]); setSlime([]); }, [id, dim]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const dimInfo = info?.world.dims.find((d) => d.dim === dim);
  const why = !info ? null : info.blocked ?? (dimInfo && !dimInfo.supported ? dimInfo.note ?? "This dimension can’t be predicted." : null);
  const usable = on && !!info && !why;
  const scale = scaleOf(view);

  // Biome pictures for visible regions.
  const wanted = useMemo(() => (usable && scale >= SEED_MIN_SCALE ? visibleRegions(view, w, h) : []), [usable, scale, view, w, h]);
  useEffect(() => {
    const todo = wanted.filter(([x, z]) => !tiles[`${x},${z}`]).slice(0, Math.max(0, PARALLEL - inflight.current));
    if (!todo.length) return;
    const g = gen.current;
    setTiles((t) => { const n = { ...t }; todo.forEach(([x, z]) => { n[`${x},${z}`] = "loading"; }); return n; });
    for (const [x, z] of todo) {
      const k = `${x},${z}`;
      inflight.current++;
      apiSeed.biomes(id, dim, x, z).then((t) => {
        if (g !== gen.current) return;
        const bytes = Uint8Array.from(atob(t.pngBase64), (c) => c.charCodeAt(0));
        const url = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
        urls.current.push(url);
        setTiles((m) => ({ ...m, [k]: { url, names: t.names } }));
      }).catch((e) => { if (g === gen.current) setTiles((m) => ({ ...m, [k]: { error: errText(e) } })); })
        .finally(() => { if (g === gen.current) { inflight.current--; setTiles((m) => ({ ...m })); } });
    }
  }, [wanted, tiles, id, dim]);

  // Structures in view (at most 4096 blocks across, around the centre), after the view settles.
  const key = `${Math.round(view.cx / 256)},${Math.round(view.cz / 256)},${view.zoom},${[...kinds].sort().join()}`;
  useEffect(() => {
    if (!usable || !kinds.size) { setFound([]); return; }
    const half = Math.min(2048, Math.ceil(Math.max(w, h) / 2 / scale) + 256);
    const g = gen.current;
    const t = setTimeout(() => {
      apiSeed.structures(id, dim, [...kinds], Math.floor(view.cx - half), Math.floor(view.cz - half), Math.floor(view.cx + half), Math.floor(view.cz + half))
        .then((f) => { if (g === gen.current) setFound(f); }).catch(() => {});
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usable, key, dim, id]);

  // Spawn and strongholds (Overworld), once.
  useEffect(() => {
    if (!usable || dim !== "overworld" || marks.strongholds.length) return;
    apiSeed.landmarks(id).then(setMarks).catch(() => {});
  }, [usable, dim, id, marks.strongholds.length]);

  // Slime chunks when zoomed in far enough to see chunks.
  const skey = `${Math.floor(view.cx / 64)},${Math.floor(view.cz / 64)},${view.zoom}`;
  useEffect(() => {
    if (!usable || !showSlime || dim !== "overworld" || scale < 0.5) { setSlime([]); return; }
    const hw = w / 2 / scale, hh = h / 2 / scale;
    const c0 = [Math.floor((view.cx - hw) / 16), Math.floor((view.cz - hh) / 16)], c1 = [Math.ceil((view.cx + hw) / 16), Math.ceil((view.cz + hh) / 16)];
    if (c1[0] - c0[0] > 256 || c1[1] - c0[1] > 256) { setSlime([]); return; }
    apiSeed.slime(id, c0[0], c0[1], c1[0], c1[1]).then(setSlime).catch(() => setSlime([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usable, showSlime, dim, skey, w, h, id]);

  const drawing = Object.values(tiles).some((t) => t === "loading");
  return { info, err, usable, why, tiles, found, spawn: marks.spawn, strongholds: marks.strongholds, slime, kinds, setKinds, showSlime, setShowSlime, drawing };
}

const DIM_NAME: Record<MapDim, string> = { overworld: "Overworld", nether: "Nether", end: "The End" };

/** Seed-mode controls: what's predicted, filters, slime chunks, find nearest. */
export function SeedTools({ L, dim, nearKind, setNearKind, onFind, scale, onAbout }: {
  L: SeedLayer; dim: MapDim; nearKind: string; setNearKind: (k: string) => void; onFind: () => void; scale: number; onAbout: () => void;
}) {
  if (L.err) return <Note tone="bad" title="Couldn’t start the seed prediction">{L.err}</Note>;
  if (!L.info) return <div className="skeleton" style={{ height: 40 }} />;
  if (L.why) return <Note tone="info" title="Seed prediction is off here">{L.why}</Note>;
  const kinds = L.info.structures;
  const here = kinds.filter((k) => k.dim === dim);
  const findable = kinds.filter((k) => k.status !== "off");
  const toggle = (k: string, on: boolean) => { const n = new Set(L.kinds); if (on) n.add(k); else n.delete(k); L.setKinds(n); };
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="map-tools row wrap" role="toolbar" aria-label="Seed prediction controls">
        <span className="tag warn" title="Predicted from the seed, not read from the world">Prediction</span>
        <details className="seed-filter">
          <summary className="btn sm">Structures ({here.filter((k) => L.kinds.has(k.key) && k.status !== "off").length})</summary>
          <div className="seed-filter-menu" role="group" aria-label={`Structures to show in ${DIM_NAME[dim]}`}>
            {here.map((k) => <label key={k.key} className="check" title={k.note ?? undefined}>
              <input type="checkbox" disabled={k.status === "off"} checked={k.status !== "off" && L.kinds.has(k.key)} onChange={(e) => toggle(k.key, e.target.checked)} />
              <span>{k.label}{k.status === "uncertain" ? <span className="muted"> · may not be there</span> : null}{k.status === "off" ? <span className="muted"> · off: {k.note}</span> : null}</span>
            </label>)}
            {!here.length && <p className="small muted">No structures predicted in this dimension.</p>}
          </div>
        </details>
        {dim === "overworld" && <label className="check"><input type="checkbox" checked={L.showSlime} onChange={(e) => L.setShowSlime(e.target.checked)} /><span>Slime chunks</span></label>}
        <form className="row" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); onFind(); }}>
          <label className="row" style={{ gap: 6, alignItems: "center" }}><span className="small">Find nearest</span>
            <select className="input" value={nearKind} onChange={(e) => setNearKind(e.target.value)}>
              {(["overworld", "nether", "end"] as MapDim[]).map((d) => <optgroup key={d} label={DIM_NAME[d]}>{findable.filter((k) => k.dim === d).map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</optgroup>)}
            </select></label>
          <button className="btn sm" type="submit">Find from centre</button>
        </form>
        <button className="linkbtn small" type="button" onClick={onAbout}>Why predictions can differ</button>
      </div>
      {scale < SEED_MIN_SCALE && <p className="small muted">Zoom in to see predicted biomes.</p>}
      {L.showSlime && dim === "overworld" && scale < 0.5 && <p className="small muted">Zoom in to 1:2 or closer to see slime chunks.</p>}
      <p className="small muted seed-key"><span className="seed-mark checked inline"><span className="seed-mark-g">V</span></span> matched the real game on this version · <span className="seed-mark uncertain inline"><span className="seed-mark-g">V</span></span> may not be there · letters are the first letter of the structure</p>
    </div>
  );
}

/** The picture layers (biomes, slime chunks) under everything else. */
export function SeedTiles({ L, view, w, h }: { L: SeedLayer; view: View; w: number; h: number }) {
  const scale = scaleOf(view);
  return <>
    {Object.entries(L.tiles).map(([k, t]) => {
      const [x, z] = k.split(",").map(Number);
      const { sx, sy } = toScreen(view, w, h, x * REGION, z * REGION);
      const px = REGION * scale;
      if (sx > w || sy > h || sx + px < 0 || sy + px < 0) return null;
      const style = { left: sx, top: sy, width: px, height: px };
      return typeof t === "object" && "url" in t ? <img key={k} className="map-tile px" src={t.url} alt="" draggable={false} style={style} /> : <div key={k} className={`map-tile ghost${typeof t === "object" ? " bad" : ""}`} style={style} />;
    })}
    {L.slime.map(([cx, cz]) => { const { sx, sy } = toScreen(view, w, h, cx * 16, cz * 16); return <span key={`s${cx},${cz}`} className="seed-slime" style={{ left: sx, top: sy, width: 16 * scale, height: 16 * scale }} aria-hidden />; })}
  </>;
}

/** Markers for predicted structures, strongholds and spawn. */
export function SeedMarks({ L, view, w, h, dim, highlight }: { L: SeedLayer; view: View; w: number; h: number; dim: MapDim; highlight: string | null }) {
  const status = (k: string) => L.info?.structures.find((s) => s.key === k)?.status ?? "uncertain";
  const scale = scaleOf(view);
  const at = (x: number, z: number) => toScreen(view, w, h, x + 0.5, z + 0.5);
  const inView = (sx: number, sy: number) => sx > -30 && sy > -30 && sx < w + 30 && sy < h + 30;
  return <>
    {L.found.map((f) => { const { sx, sy } = at(f.x, f.z); if (!inView(sx, sy)) return null; const st = status(f.key); const id = `${f.key}:${f.x},${f.z}`;
      return <span key={id} className={`seed-mark ${st}${highlight === id ? " hl" : ""}`} style={{ left: sx, top: sy }} title={`${f.label} (predicted) · X ${f.x}, Z ${f.z}${st === "uncertain" ? " · may not be there" : ""}`} aria-hidden>
        <span className="seed-mark-g">{f.label.charAt(0)}</span>{scale >= 0.5 && <span className="seed-mark-l">{f.label}</span>}</span>; })}
    {dim === "overworld" && L.strongholds.map(([x, z]) => { const { sx, sy } = at(x, z); return inView(sx, sy) ? <span key={`sh${x},${z}`} className={`seed-mark checked sh${highlight === `stronghold:${x},${z}` ? " hl" : ""}`} style={{ left: sx, top: sy }} title={`Stronghold (predicted) · X ${x}, Z ${z}`} aria-hidden><span className="seed-mark-g">S</span>{scale >= 0.5 && <span className="seed-mark-l">Stronghold</span>}</span> : null; })}
    {dim === "overworld" && L.spawn && (() => { const { sx, sy } = at(L.spawn[0], L.spawn[1]); return inView(sx, sy) ? <span className="seed-mark uncertain spawn" style={{ left: sx, top: sy }} title={`World spawn (predicted, can be a few blocks off) · X ${L.spawn[0]}, Z ${L.spawn[1]}`} aria-hidden><span className="seed-mark-g">★</span><span className="seed-mark-l">Spawn</span></span> : null; })()}
  </>;
}
