// Map tab (Phase 3F stage 3): the saved world drawn from above, read-only.
// Pan with drag or arrow keys, zoom with the wheel, buttons or + and -. Pins stay on this PC.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Crosshair, MapPin, Minus, Plus, Trash2 } from "lucide-react";
import { apiMap, errText, fmtBytes, type MapDim, type MapRegions, type TileStats } from "../api";
import { cleanPinName, loadPins, parseCoords, REGION, savePins, scaleOf, toScreen, toWorld, visibleRegions, zoomAt, ZOOMS, type Pin, type View } from "../mapView";
import { useApp } from "../state";
import { Note, Seg } from "../components/ui";
import type { Server } from "../data/types";

const DIM_LABEL: Record<MapDim, string> = { overworld: "Overworld", nether: "Nether", end: "The End" };
type TileState = { url: string; stats: TileStats } | { error: string } | "loading";

export function MapLive({ s }: { s: Server }) {
  const { toast, confirm } = useApp();
  const [dim, setDim] = useState<MapDim>("overworld");
  const [info, setInfo] = useState<MapRegions | null>(null);
  const [err, setErr] = useState("");
  const [view, setView] = useState<View>({ cx: 0, cz: 0, zoom: 3 });
  const [size, setSize] = useState({ w: 800, h: 520 });
  const [tiles, setTiles] = useState<Record<string, TileState>>({});
  const [hover, setHover] = useState<{ x: number; z: number } | null>(null);
  const [goText, setGoText] = useState("");
  const [goErr, setGoErr] = useState("");
  const [pins, setPins] = useState<Pin[]>([]);
  const [pinName, setPinName] = useState("");
  const [announce, setAnnounce] = useState("");
  const boxRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; v: View } | null>(null);
  const urls = useRef<string[]>([]);

  const load = useCallback(() => {
    setInfo(null); setErr("");
    apiMap.regions(s.id, dim).then((r) => {
      setInfo(r);
      setPins(loadPins(s.id, r.world, dim));
      // Start over the middle of the saved terrain, nearest to 0,0.
      const near = [...r.regions].sort((a, b) => Math.hypot(a.x + 0.5, a.z + 0.5) - Math.hypot(b.x + 0.5, b.z + 0.5))[0];
      setView((v) => ({ ...v, cx: near ? (near.x === 0 || near.x === -1 ? 0 : near.x * REGION + REGION / 2) : 0, cz: near ? (near.z === 0 || near.z === -1 ? 0 : near.z * REGION + REGION / 2) : 0 }));
    }).catch((e) => setErr(errText(e)));
  }, [s.id, dim]);
  const gen = useRef(0);
  useEffect(() => { gen.current++; setTiles({}); load(); }, [load]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  // Viewport size.
  useEffect(() => {
    const el = boxRef.current; if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el); return () => ro.disconnect();
  }, [info]);

  const have = useMemo(() => new Set(info?.regions.map((r) => `${r.x},${r.z}`) ?? []), [info]);
  const wanted = useMemo(() => visibleRegions(view, size.w, size.h).filter(([x, z]) => have.has(`${x},${z}`)), [view, size, have]);

  // Fetch visible tiles one at a time (the backend draws one at a time anyway).
  const queue = useRef(false);
  useEffect(() => {
    if (queue.current) return;
    const next = wanted.find(([x, z]) => !tiles[`${x},${z}`]);
    if (!next) return;
    const [x, z] = next; const k = `${x},${z}`;
    queue.current = true;
    setTiles((t) => ({ ...t, [k]: "loading" }));
    const g = gen.current;
    apiMap.tile(s.id, dim, x, z).then((t) => {
      if (g !== gen.current) return; // dimension changed meanwhile
      const bytes = Uint8Array.from(atob(t.pngBase64), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
      urls.current.push(url);
      setTiles((m) => ({ ...m, [k]: { url, stats: t.meta.stats } }));
    }).catch((e) => { if (g === gen.current) setTiles((m) => ({ ...m, [k]: { error: errText(e) } })); })
      .finally(() => { queue.current = false; setTiles((m) => ({ ...m })); });
  }, [wanted, tiles, s.id, dim]);

  const scale = scaleOf(view);
  const pan = (dx: number, dy: number) => setView((v) => ({ ...v, cx: v.cx + dx / scaleOf(v), cz: v.cz + dy / scaleOf(v) }));
  const zoom = (step: number, sx?: number, sy?: number) => setView((v) => {
    const n = zoomAt(v, size.w, size.h, step, sx, sy);
    if (n.zoom !== v.zoom) setAnnounce(`Zoom ${zoomLabel(ZOOMS[n.zoom])}`);
    return n;
  });
  const goTo = (x: number, z: number, label?: string) => { setView((v) => ({ ...v, cx: x + 0.5, cz: z + 0.5 })); setAnnounce(`Centred on ${label ? label + ", " : ""}X ${x}, Z ${z}`); boxRef.current?.focus(); };

  const onKey = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 256 : 64;
    const k = e.key;
    if (k === "ArrowLeft") pan(-step, 0); else if (k === "ArrowRight") pan(step, 0);
    else if (k === "ArrowUp") pan(0, -step); else if (k === "ArrowDown") pan(0, step);
    else if (k === "+" || k === "=") zoom(1); else if (k === "-" || k === "_") zoom(-1);
    else if (k === "Home") goTo(0, 0, "0, 0");
    else return;
    e.preventDefault();
  };
  const rel = (e: { clientX: number; clientY: number }) => { const r = boxRef.current!.getBoundingClientRect(); return { sx: e.clientX - r.left, sy: e.clientY - r.top }; };
  // Wheel zooms the map only; a passive React listener can't stop the page scrolling too.
  const zoomRef = useRef(zoom); zoomRef.current = zoom;
  useEffect(() => {
    const el = boxRef.current; if (!el) return;
    const f = (e: WheelEvent) => { e.preventDefault(); const r = el.getBoundingClientRect(); zoomRef.current(e.deltaY < 0 ? 1 : -1, e.clientX - r.left, e.clientY - r.top); };
    el.addEventListener("wheel", f, { passive: false });
    return () => el.removeEventListener("wheel", f);
  }, [info]);
  // Keep the saved-pictures size current once drawing settles.
  const drawing = Object.values(tiles).some((t) => t === "loading");
  useEffect(() => {
    if (drawing || !info) return;
    apiMap.regions(s.id, dim).then((r) => setInfo((i) => (i && i.world === r.world && i.dim === r.dim ? { ...i, cacheBytes: r.cacheBytes } : i))).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawing]);

  const centre = { x: Math.floor(view.cx), z: Math.floor(view.cz) };
  const addPin = () => {
    if (!info) return;
    const name = cleanPinName(pinName) || `Pin ${pins.length + 1}`;
    const next = [...pins, { id: crypto.randomUUID(), name, x: centre.x, z: centre.z }];
    if (!savePins(s.id, info.world, dim, next)) { toast("Couldn’t save the pin on this PC.", "bad"); return; }
    setPins(next); setPinName(""); setAnnounce(`Pin “${name}” added at X ${centre.x}, Z ${centre.z}`);
  };
  const removePin = (p: Pin) => {
    if (!info) return;
    const next = pins.filter((x) => x.id !== p.id);
    if (!savePins(s.id, info.world, dim, next)) { toast("Couldn’t save the change on this PC.", "bad"); return; }
    setPins(next); setAnnounce(`Pin “${p.name}” removed`);
  };
  const clearCache = () => confirm({
    title: "Clear saved map pictures?", action: "Clear pictures",
    body: <div className="stack-12"><p>Removes the map pictures CubeDock saved for {s.name} ({fmtBytes(info?.cacheBytes ?? 0)}). <b>The world isn’t touched.</b></p><p className="small muted">The map is drawn again the next time you look at it. Pins are kept.</p></div>,
    onConfirm: () => apiMap.clearCache(s.id).then((n) => { toast(`Freed ${fmtBytes(n)}`); urls.current.forEach((u) => URL.revokeObjectURL(u)); urls.current = []; setTiles({}); load(); }).catch((e) => toast(errText(e), "bad")),
  });

  // Text summary of what's drawn (also for screen readers).
  const done = Object.values(tiles).filter((t): t is { url: string; stats: TileStats } => typeof t === "object" && "url" in t);
  const errors = Object.values(tiles).filter((t): t is { error: string } => typeof t === "object" && "error" in t);
  const sum = done.reduce((a, t) => ({ chunks: a.chunks + t.stats.chunks, unreadable: a.unreadable + t.stats.unreadable, tooOld: a.tooOld + t.stats.tooOld, unsupported: a.unsupported + t.stats.unsupported }), { chunks: 0, unreadable: 0, tooOld: 0, unsupported: 0 });
  const unknown = new Map<string, number>();
  done.forEach((t) => t.stats.unknownBlocks.forEach(([n, c]) => unknown.set(n, (unknown.get(n) ?? 0) + c)));
  const unknownTop = [...unknown.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const loading = Object.values(tiles).some((t) => t === "loading");

  const head = (
    <div className="spread" style={{ flexWrap: "wrap", gap: 12 }}>
      <div><h2>World map</h2><p className="small muted">Drawn from the world saved on this PC{info ? ` (“${info.world}”)` : ""}. It only reads the world files and is never shared.</p></div>
      <Seg label="Dimension" value={dim} onChange={setDim} options={(["overworld", "nether", "end"] as MapDim[]).map((v) => ({ v, l: DIM_LABEL[v] }))} />
    </div>
  );

  if (err) return <div className="stack-16" style={{ maxWidth: 1100 }}>{head}<Note tone="bad" title="Couldn’t read the map">{err}</Note></div>;
  if (!info) return <div className="stack-16" style={{ maxWidth: 1100 }}>{head}<div className="skeleton" style={{ height: 420 }} /></div>;
  if (!info.hasTerrain) return <div className="stack-16" style={{ maxWidth: 1100 }}>{head}
    <div className="empty"><h3>Nothing to draw yet</h3><p style={{ maxWidth: 520 }}>{dim === "overworld" ? "The world hasn’t been saved yet. Start the server once and the map appears here." : `No one has visited ${DIM_LABEL[dim]} yet, so it has no saved terrain. It appears once a player goes there.`}</p></div></div>;

  return (
    <div className="stack-16" style={{ maxWidth: 1100 }}>
      {head}
      {dim === "nether" && <Note tone="info">The Nether has a solid roof, so the map shows a slice from height {info.netherSliceY} down.</Note>}
      <div className="map-tools row wrap" role="toolbar" aria-label="Map controls">
        <div className="row" style={{ gap: 4 }}>
          <button className="btn sm icon" aria-label="Zoom out" title="Zoom out (−)" disabled={view.zoom === 0} onClick={() => zoom(-1)}><Minus size={14} /></button>
          <span className="small mono map-zoom" aria-live="off">{zoomLabel(scale)}</span>
          <button className="btn sm icon" aria-label="Zoom in" title="Zoom in (+)" disabled={view.zoom === ZOOMS.length - 1} onClick={() => zoom(1)}><Plus size={14} /></button>
        </div>
        <form className="row map-go" onSubmit={(e) => { e.preventDefault(); const c = parseCoords(goText); if (!c) { setGoErr("Type two numbers, X and Z, like 100, -250."); return; } setGoErr(""); goTo(c.x, c.z); }}>
          <label className="field row" style={{ gap: 6, alignItems: "center" }}><span className="small">Go to X, Z</span>
            <input className="input mono" style={{ width: 150 }} value={goText} placeholder="100, -250" aria-invalid={!!goErr} aria-describedby={goErr ? "map-go-err" : undefined} onChange={(e) => setGoText(e.target.value)} /></label>
          <button className="btn sm" type="submit"><Crosshair size={13} />Go</button>
          <button className="btn sm ghost" type="button" onClick={() => goTo(0, 0, "0, 0")}>Centre on 0, 0</button>
        </form>
      </div>
      {goErr && <p id="map-go-err" className="small tone-bad">▲ {goErr}</p>}

      <div ref={boxRef} className="map-view" tabIndex={0} role="application"
        aria-label={`Map of ${DIM_LABEL[dim]}. Centre X ${centre.x}, Z ${centre.z}. Arrow keys move, Shift moves further, plus and minus zoom, Home goes to 0, 0.`}
        aria-describedby="map-summary"
        onKeyDown={onKey}
        onPointerDown={(e) => { if (e.button !== 0) return; (e.target as Element).setPointerCapture?.(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, v: view }; }}
        onPointerMove={(e) => {
          const p = rel(e); setHover(toWorld(view, size.w, size.h, p.sx, p.sy));
          const d = drag.current; if (!d) return;
          const s0 = scaleOf(d.v); setView({ ...d.v, cx: d.v.cx - (e.clientX - d.x) / s0, cz: d.v.cz - (e.clientY - d.y) / s0 });
        }}
        onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} onPointerLeave={() => setHover(null)}>
        {info.regions.map((r) => {
          const t = tiles[`${r.x},${r.z}`];
          const { sx, sy } = toScreen(view, size.w, size.h, r.x * REGION, r.z * REGION);
          const px = REGION * scale;
          if (sx > size.w || sy > size.h || sx + px < 0 || sy + px < 0) return null;
          const style = { left: sx, top: sy, width: px, height: px };
          if (t && typeof t === "object" && "url" in t) return <img key={`${r.x},${r.z}`} className={`map-tile${scale >= 1 ? " px" : ""}`} src={t.url} alt="" draggable={false} style={style} />;
          return <div key={`${r.x},${r.z}`} className={`map-tile ghost${t && typeof t === "object" ? " bad" : ""}`} style={style} title={t && typeof t === "object" && "error" in t ? t.error : "Drawing…"} />;
        })}
        {pins.map((p) => { const { sx, sy } = toScreen(view, size.w, size.h, p.x + 0.5, p.z + 0.5); return sx < -40 || sy < -40 || sx > size.w + 40 || sy > size.h + 40 ? null :
          <span key={p.id} className="map-pin" style={{ left: sx, top: sy }} aria-hidden><MapPin size={18} /><span className="map-pin-l">{p.name}</span></span>; })}
        <span className="map-cross" aria-hidden />
      </div>
      <div className="spread small" style={{ flexWrap: "wrap", gap: 8 }}>
        <span className="mono">{hover ? `Pointer X ${hover.x}, Z ${hover.z}` : `Centre X ${centre.x}, Z ${centre.z}`}</span>
        <span className="muted">{loading ? "Drawing…" : "Drag or use arrow keys to move · wheel or + − to zoom"}</span>
      </div>
      <p className="sr-only" role="status">{announce}</p>

      <section className="panel" aria-labelledby="map-pins-h">
        <div className="panel-h"><h3 id="map-pins-h">My pins</h3><span className="small muted">Saved on this PC only, per world and dimension</span></div>
        <div className="panel-b stack-12">
          <form className="row wrap" onSubmit={(e) => { e.preventDefault(); addPin(); }}>
            <label className="field row" style={{ gap: 6, alignItems: "center" }}><span className="small">Name</span><input className="input" style={{ width: 200 }} maxLength={40} value={pinName} onChange={(e) => setPinName(e.target.value)} placeholder={`Pin ${pins.length + 1}`} /></label>
            <button className="btn sm" type="submit"><MapPin size={13} />Pin the centre (X {centre.x}, Z {centre.z})</button>
          </form>
          {pins.length === 0 ? <p className="small muted">No pins yet. Move the map so the cross is on a place, then pin it.</p> :
            <ul className="map-pins">{pins.map((p) => <li key={p.id} className="row">
              <MapPin size={14} aria-hidden /><span className="grow">{p.name} <span className="mono small muted">X {p.x}, Z {p.z}</span></span>
              <button className="btn sm ghost" onClick={() => goTo(p.x, p.z, p.name)}>Go to</button>
              <button className="btn sm ghost icon" aria-label={`Remove pin ${p.name}`} title="Remove pin" onClick={() => removePin(p)}><Trash2 size={13} /></button>
            </li>)}</ul>}
        </div>
      </section>

      <section className="panel" aria-labelledby="map-sum-h">
        <div className="panel-h"><h3 id="map-sum-h">What the map shows</h3><button className="btn sm ghost" onClick={clearCache} disabled={!info.cacheBytes}>Clear saved pictures ({fmtBytes(info.cacheBytes)})</button></div>
        <div className="panel-b small stack" id="map-summary">
          <p>{info.regions.length} saved area{info.regions.length === 1 ? "" : "s"} of 512 × 512 blocks in {DIM_LABEL[dim]}. {done.length} drawn so far ({sum.chunks.toLocaleString()} chunks).</p>
          {sum.unreadable > 0 && <p>◆ {sum.unreadable} chunk{sum.unreadable === 1 ? " was" : "s were"} being saved or couldn’t be read, and {sum.unreadable === 1 ? "is" : "are"} left blank. They’re drawn next time.</p>}
          {sum.tooOld > 0 && <p>◆ {sum.tooOld} chunk{sum.tooOld === 1 ? " was" : "s were"} saved by Minecraft older than 1.18 and {sum.tooOld === 1 ? "isn’t" : "aren’t"} drawn.</p>}
          {sum.unsupported > 0 && <p>◆ {sum.unsupported} chunk{sum.unsupported === 1 ? " uses" : "s use"} a compression CubeDock can’t read yet, so {sum.unsupported === 1 ? "it’s" : "they’re"} left blank.</p>}
          {errors.length > 0 && <p className="tone-bad">▲ {errors.length} area{errors.length === 1 ? "" : "s"} couldn’t be drawn: {errors[0].error}</p>}
          {unknownTop.length > 0 && <p>■ Shown in grey because CubeDock doesn’t know their colour: <span className="mono">{unknownTop.map(([n]) => n).join(", ")}</span>.</p>}
          <p className="muted">The map shows the world as last saved. Minecraft saves every few minutes, so very recent changes may not be on it yet.</p>
        </div>
      </section>
    </div>
  );
}

function zoomLabel(s: number) { return s >= 1 ? `${s}×` : `1:${1 / s}`; }
