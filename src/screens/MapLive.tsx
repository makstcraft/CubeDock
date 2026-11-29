// Map tab (Phase 3F): the saved world drawn from above, read-only.
// Pan with drag or arrow keys, zoom with the wheel, buttons or + and -. Right-click (or Shift+F10 /
// the Menu key) for pins, coordinates and details. Pins stay on this PC.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Copy, Crosshair, Info, MapPin, Minus, Navigation, Pencil, Plus, Trash2, User, X } from "lucide-react";
import { MapPlayerPanel } from "../components/MapPlayerPanel";
import { SeedMarks, SeedTiles, SeedTools, useSeedLayer } from "../components/SeedLayer";
import { apiMap, apiSeed, errText, fmtBytes, type MapDim, type MapPlayers, type MapRegions, type TileStats } from "../api";
import { ago, cleanPinName, loadPins, marksIn, parseCoords, playerMarks, REGION, savePins, scaleOf, toScreen, toWorld, visibleRegions, zoomAt, ZOOMS, type Pin, type PlayerMark, type View } from "../mapView";
import { useApp } from "../state";
import { Explain, Line, Modal, Note, Seg } from "../components/ui";
import { openMenu, type MenuItem } from "../components/ContextMenu";
import type { Server } from "../data/types";

const DIM_LABEL: Record<MapDim, string> = { overworld: "Overworld", nether: "Nether", end: "The End" };
type TileState = { url: string; stats: TileStats } | { error: string } | "loading";
/** Tiles requested at once. Saved pictures come back quickly; new ones are drawn one at a time by the app. */
const PARALLEL = 3;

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
  const [pinEdit, setPinEdit] = useState<{ pin?: Pin; x: number; z: number; name: string } | null>(null);
  const [about, setAbout] = useState(false);
  const [mode, setMode] = useState<"world" | "seed">("world");
  const [nearKind, setNearKind] = useState("village");
  const [hl, setHl] = useState<string | null>(null);
  const [biomeHere, setBiomeHere] = useState<string | null>(null);
  const [people, setPeople] = useState<MapPlayers | null>(null);
  const [peopleErr, setPeopleErr] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [announce, setAnnounce] = useState("");
  const boxRef = useRef<HTMLDivElement>(null);
  const goRef = useRef<HTMLInputElement>(null);
  const drag = useRef<{ x: number; y: number; v: View; moved: boolean } | null>(null);
  const urls = useRef<string[]>([]);

  const pending = useRef<{ x: number; z: number } | null>(null);
  const load = useCallback(() => {
    setInfo(null); setErr("");
    apiMap.regions(s.id, dim).then((r) => {
      setInfo(r);
      setPins(loadPins(s.id, r.world, dim));
      // Centre on a player picked in another dimension, else over the terrain nearest to 0, 0.
      const p = pending.current; pending.current = null;
      if (p) { setView((v) => ({ ...v, cx: p.x + 0.5, cz: p.z + 0.5 })); return; }
      const near = [...r.regions].sort((a, b) => Math.hypot(a.x + 0.5, a.z + 0.5) - Math.hypot(b.x + 0.5, b.z + 0.5))[0];
      setView((v) => ({ ...v, cx: near ? (near.x === 0 || near.x === -1 ? 0 : near.x * REGION + REGION / 2) : 0, cz: near ? (near.z === 0 || near.z === -1 ? 0 : near.z * REGION + REGION / 2) : 0 }));
    }).catch((e) => setErr(errText(e)));
  }, [s.id, dim]);
  const gen = useRef(0);
  useEffect(() => { gen.current++; inflight.current = 0; setTiles({}); load(); }, [load]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  // Players: read once, and every 4 s while the server runs (each call also asks the server
  // where online players are; the answer shows on the next call).
  const running = s.status === "running";
  useEffect(() => {
    let stop = false;
    const get = () => apiMap.players(s.id).then((p) => { if (!stop) { setPeople(p); setPeopleErr(""); setNow(Date.now()); } })
      .catch((e) => { if (!stop) setPeopleErr(errText(e)); });
    get();
    if (!running) return () => { stop = true; };
    const t = setInterval(get, 4000);
    return () => { stop = true; clearInterval(t); };
  }, [s.id, running]);
  const marks = useMemo(() => (people ? playerMarks(people.online, people.offline, now) : []), [people, now]);
  const here = useMemo(() => marksIn(marks, dim), [marks, dim]);
  const selected = marks.find((m) => m.key === sel) ?? null;

  // Viewport size.
  useEffect(() => {
    const el = boxRef.current; if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el); return () => ro.disconnect();
  }, [info]);

  const have = useMemo(() => new Map(info?.regions.map((r) => [`${r.x},${r.z}`, r.cached]) ?? []), [info]);
  // Visible tiles, saved pictures first (they appear at once), then nearest the centre.
  const wanted = useMemo(() => mode === "seed" ? [] : visibleRegions(view, size.w, size.h).filter(([x, z]) => have.has(`${x},${z}`))
    .sort((a, b) => Number(!have.get(`${a[0]},${a[1]}`)) - Number(!have.get(`${b[0]},${b[1]}`))), [view, size, have, mode]);

  const inflight = useRef(0);
  useEffect(() => {
    const todo = wanted.filter(([x, z]) => !tiles[`${x},${z}`]).slice(0, Math.max(0, PARALLEL - inflight.current));
    if (!todo.length) return;
    const g = gen.current;
    setTiles((t) => { const n = { ...t }; todo.forEach(([x, z]) => { n[`${x},${z}`] = "loading"; }); return n; });
    for (const [x, z] of todo) {
      const k = `${x},${z}`;
      inflight.current++;
      apiMap.tile(s.id, dim, x, z).then((t) => {
        if (g !== gen.current) return; // dimension changed meanwhile
        const bytes = Uint8Array.from(atob(t.pngBase64), (c) => c.charCodeAt(0));
        const url = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
        urls.current.push(url);
        setTiles((m) => ({ ...m, [k]: { url, stats: t.meta.stats } }));
      }).catch((e) => { if (g === gen.current) setTiles((m) => ({ ...m, [k]: { error: errText(e) } })); })
        .finally(() => { if (g === gen.current) { inflight.current--; setTiles((m) => ({ ...m })); } });
    }
  }, [wanted, tiles, s.id, dim]);

  const scale = scaleOf(view);
  const seedL = useSeedLayer(s.id, dim, view, size.w, size.h, mode === "seed");
  // Predicted biome under the pointer (seed mode), asked at most every 300 ms.
  const hoverKey = hover && mode === "seed" && seedL.usable ? `${hover.x >> 3},${hover.z >> 3}` : "";
  useEffect(() => {
    if (!hoverKey || !hover) { setBiomeHere(null); return; }
    const t = setTimeout(() => apiSeed.biomeAt(s.id, dim, hover.x, hover.z).then(setBiomeHere).catch(() => setBiomeHere(null)), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hoverKey, dim, s.id]);
  const findNearest = async () => {
    const k = seedL.info?.structures.find((x) => x.key === nearKind);
    if (!k) return;
    const from = { x: Math.floor(view.cx), z: Math.floor(view.cz) };
    try {
      const f = await apiSeed.nearest(s.id, nearKind, from.x, from.z);
      if (!f) { toast(`No ${k.label.toLowerCase()} predicted within 10,000 blocks.`, "info"); return; }
      if (k.dim !== dim) { pending.current = { x: f.x, z: f.z }; setDim(k.dim); } else goTo(f.x, f.z, `${f.label} (predicted)`);
      setHl(`${f.key}:${f.x},${f.z}`);
      if (!seedL.kinds.has(f.key)) seedL.setKinds(new Set([...seedL.kinds, f.key]));
      const d = Math.round(Math.hypot(f.x - from.x, f.z - from.z));
      setAnnounce(`Nearest ${f.label.toLowerCase()} (predicted): X ${f.x}, Z ${f.z}, ${d.toLocaleString()} blocks away${k.status === "uncertain" ? ". It may not be there." : "."}`);
      toast(`${f.label} predicted at X ${f.x}, Z ${f.z} (${d.toLocaleString()} blocks)`);
    } catch (e) { toast(errText(e), "bad"); }
  };
  const pan = (dx: number, dy: number) => setView((v) => ({ ...v, cx: v.cx + dx / scaleOf(v), cz: v.cz + dy / scaleOf(v) }));
  const zoom = (step: number, sx?: number, sy?: number) => setView((v) => {
    const n = zoomAt(v, size.w, size.h, step, sx, sy);
    if (n.zoom !== v.zoom) setAnnounce(`Zoom ${zoomLabel(ZOOMS[n.zoom])}`);
    return n;
  });
  const goTo = (x: number, z: number, label?: string) => { setView((v) => ({ ...v, cx: x + 0.5, cz: z + 0.5 })); setAnnounce(`Centred on ${label ? label + ", " : ""}X ${x}, Z ${z}`); boxRef.current?.focus(); };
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

  // ---- players
  const dimOfId = (id: string | null): MapDim | null => id === "minecraft:overworld" ? "overworld" : id === "minecraft:the_nether" ? "nether" : id === "minecraft:the_end" ? "end" : null;
  const showPlayer = (m: PlayerMark) => {
    setSel(m.key);
    if (m.x === null || m.z === null) { setAnnounce(`${m.name}: position not known yet`); return; }
    const d = dimOfId(m.dim);
    if (d && d !== dim) { pending.current = { x: m.x, z: m.z }; setDim(d); setAnnounce(`${m.name} is in ${DIM_LABEL[d]}. Showing ${DIM_LABEL[d]}.`); return; }
    goTo(m.x, m.z, m.name);
  };

  // ---- pins
  const storePins = (next: Pin[], said: string) => {
    if (!info) return;
    if (!savePins(s.id, info.world, dim, next)) { toast("Couldn’t save the pin on this PC.", "bad"); return; }
    setPins(next); setAnnounce(said);
  };
  const savePinEdit = () => {
    if (!pinEdit) return;
    const name = cleanPinName(pinEdit.name) || `Pin ${pins.length + 1}`;
    if (pinEdit.pin) storePins(pins.map((p) => (p.id === pinEdit.pin!.id ? { ...p, name } : p)), `Pin renamed to “${name}”`);
    else storePins([...pins, { id: crypto.randomUUID(), name, x: pinEdit.x, z: pinEdit.z }], `Pin “${name}” added at X ${pinEdit.x}, Z ${pinEdit.z}`);
    setPinEdit(null);
  };
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); toast(`Copied “${text}”`); } catch { toast("Couldn’t copy: Windows blocked the clipboard.", "bad"); }
  };

  // ---- right-click menu (mouse at the pointer; keyboard at the centre cross)
  const menuAt = (e: React.MouseEvent | MouseEvent, sx: number, sy: number) => {
    const at = toWorld(view, size.w, size.h, sx, sy);
    const near = pins.find((p) => { const q = toScreen(view, size.w, size.h, p.x + 0.5, p.z + 0.5); return Math.hypot(q.sx - sx, q.sy - (sy - 9)) < 16; });
    const items: MenuItem[] = [];
    if (near) items.push(
      { label: `Rename pin “${near.name}”…`, icon: <Pencil size={14} />, onSelect: () => setPinEdit({ pin: near, x: near.x, z: near.z, name: near.name }) },
      { label: `Remove pin “${near.name}”`, icon: <Trash2 size={14} />, danger: true, onSelect: () => storePins(pins.filter((p) => p.id !== near.id), `Pin “${near.name}” removed`) },
      { sep: true });
    items.push(
      { label: "Add a pin here…", icon: <MapPin size={14} />, hint: `X ${at.x}, Z ${at.z}`, onSelect: () => setPinEdit({ x: at.x, z: at.z, name: "" }) },
      { label: "Centre the map here", icon: <Crosshair size={14} />, onSelect: () => goTo(at.x, at.z) },
      { label: "Copy coordinates", icon: <Copy size={14} />, hint: `${at.x}, ${at.z}`, onSelect: () => copy(`${at.x}, ${at.z}`) },
      { label: "Go to coordinates…", onSelect: () => setTimeout(() => goRef.current?.focus(), 0) },
    );
    // Teleport an online player to this point (lands on safe ground there).
    const movable = running ? (people?.online ?? []).map((p) => p.name).filter((n) => /^[A-Za-z0-9_]{1,16}$/.test(n)).slice(0, 5) : [];
    if (movable.length) {
      items.push({ sep: true });
      movable.forEach((n) => items.push({ label: `Teleport ${n} here`, icon: <Navigation size={14} />, hint: `X ${at.x}, Z ${at.z}`, onSelect: () => confirm({
        title: `Teleport ${n} here?`, action: "Teleport",
        body: <div className="stack-12"><p>{n} moves to X {at.x}, Z {at.z} in {DIM_LABEL[dim]}, standing on the nearest safe ground there{dim === "nether" ? " below the Nether roof" : ""}.</p><p className="small muted">Nothing in the world is changed.</p></div>,
        onConfirm: () => apiMap.playerCommand(s.id, n, { kind: "toPoint", x: at.x, z: at.z, dim }).then(() => toast(`${n} teleported`)).catch((e) => toast(errText(e), "bad")),
      }) }));
    }
    if (marks.length) {
      items.push({ sep: true });
      marks.slice(0, 8).forEach((m) => items.push({ label: `${m.online ? "● " : "○ "}${m.name}`, icon: <User size={14} />,
        hint: m.online ? "online" : m.lastSeen ? `seen ${ago(Date.now() - m.lastSeen * 1000)}` : "offline", onSelect: () => showPlayer(m) }));
    }
    if (pins.length) {
      items.push({ sep: true });
      pins.slice(0, 8).forEach((p) => items.push({ label: `Go to “${p.name}”`, icon: <MapPin size={14} />, hint: `${p.x}, ${p.z}`, onSelect: () => goTo(p.x, p.z, p.name) }));
    }
    items.push({ sep: true }, { label: "About this map…", icon: <Info size={14} />, onSelect: () => setAbout(true) });
    openMenu(e, items);
  };

  const onKey = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 256 : 64;
    const k = e.key;
    if ((k === "F10" && e.shiftKey) || k === "ContextMenu") {
      const r = boxRef.current!.getBoundingClientRect();
      const fake = { clientX: r.left + size.w / 2, clientY: r.top + size.h / 2, button: 0, currentTarget: boxRef.current, preventDefault() {}, stopPropagation() {} } as unknown as MouseEvent;
      menuAt(fake, size.w / 2, size.h / 2);
    } else if (k === "ArrowLeft") pan(-step, 0); else if (k === "ArrowRight") pan(step, 0);
    else if (k === "ArrowUp") pan(0, -step); else if (k === "ArrowDown") pan(0, step);
    else if (k === "+" || k === "=") zoom(1); else if (k === "-" || k === "_") zoom(-1);
    else if (k === "Home") goTo(0, 0, "0, 0");
    else return;
    e.preventDefault();
  };

  const clearCache = () => confirm({
    title: "Clear saved map pictures?", action: "Clear pictures",
    body: <div className="stack-12"><p>Removes the map pictures CubeDock saved for {s.name} ({fmtBytes(info?.cacheBytes ?? 0)}). <b>The world isn’t touched.</b></p><p className="small muted">The map is drawn again the next time you look at it. Pins are kept.</p></div>,
    onConfirm: () => apiMap.clearCache(s.id).then((n) => { toast(`Freed ${fmtBytes(n)}`); urls.current.forEach((u) => URL.revokeObjectURL(u)); urls.current = []; setTiles({}); setAbout(false); load(); }).catch((e) => toast(errText(e), "bad")),
  });

  // ---- text summary (screen readers get it as the map's description; also in "About this map")
  const done = Object.values(tiles).filter((t): t is { url: string; stats: TileStats } => typeof t === "object" && "url" in t);
  const errors = Object.values(tiles).filter((t): t is { error: string } => typeof t === "object" && "error" in t);
  const sum = done.reduce((a, t) => ({ chunks: a.chunks + t.stats.chunks, unreadable: a.unreadable + t.stats.unreadable, tooOld: a.tooOld + t.stats.tooOld, unsupported: a.unsupported + t.stats.unsupported }), { chunks: 0, unreadable: 0, tooOld: 0, unsupported: 0 });
  const unknown = new Map<string, number>();
  done.forEach((t) => t.stats.unknownBlocks.forEach(([n, c]) => unknown.set(n, (unknown.get(n) ?? 0) + c)));
  const unknownTop = [...unknown.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const gaps = sum.unreadable + sum.tooOld + sum.unsupported;

  const head = (
    <div className="spread" style={{ flexWrap: "wrap", gap: 12 }}>
      <div><h2>World map</h2><Explain><p className="small muted">Drawn from the world saved on this PC{info ? ` (“${info.world}”)` : ""}. Read only, never shared.</p></Explain></div>
      <div className="row wrap" style={{ gap: 8 }}>
        <Seg label="What the map shows" value={mode} onChange={(m) => { setMode(m); setAnnounce(m === "seed" ? "Showing the seed prediction" : "Showing the explored world"); }} options={[{ v: "world", l: "Explored world" }, { v: "seed", l: "Seed prediction" }]} />
        <Seg label="Dimension" value={dim} onChange={setDim} options={(["overworld", "nether", "end"] as MapDim[]).map((v) => ({ v, l: DIM_LABEL[v] }))} />
      </div>
    </div>
  );

  if (err && mode === "world") return <div className="stack-16" style={{ maxWidth: 1100 }}>{head}<Note tone="bad" title="Couldn’t read the map">{err}</Note></div>;
  if (!info) return <div className="stack-16" style={{ maxWidth: 1100 }}>{head}<div className="skeleton" style={{ height: 420 }} /></div>;
  if (!info.hasTerrain && mode === "world") return <div className="stack-16" style={{ maxWidth: 1100 }}>{head}
    <div className="empty"><h3>Nothing to draw yet</h3><p style={{ maxWidth: 520 }}>{dim === "overworld" ? "The world hasn’t been saved yet. Start the server once and the map appears here." : `No one has visited ${DIM_LABEL[dim]} yet, so it has no saved terrain. It appears once a player goes there.`}</p></div></div>;

  const summary = <>
    <p>{info.regions.length} saved area{info.regions.length === 1 ? "" : "s"} of 512 × 512 blocks in {DIM_LABEL[dim]}. {done.length} drawn so far ({sum.chunks.toLocaleString()} chunks).</p>
    {sum.unreadable > 0 && <p>◆ {sum.unreadable} chunk{sum.unreadable === 1 ? " was" : "s were"} being saved or couldn’t be read, and {sum.unreadable === 1 ? "is" : "are"} left blank. They’re drawn next time.</p>}
    {sum.tooOld > 0 && <p>◆ {sum.tooOld} chunk{sum.tooOld === 1 ? " was" : "s were"} saved by Minecraft older than 1.18 and {sum.tooOld === 1 ? "isn’t" : "aren’t"} drawn.</p>}
    {sum.unsupported > 0 && <p>◆ {sum.unsupported} chunk{sum.unsupported === 1 ? " uses" : "s use"} a compression CubeDock can’t read yet, so {sum.unsupported === 1 ? "it’s" : "they’re"} left blank.</p>}
    {errors.length > 0 && <p className="tone-bad">▲ {errors.length} area{errors.length === 1 ? "" : "s"} couldn’t be drawn: {errors[0].error}</p>}
    {unknownTop.length > 0 && <p>■ Shown in grey because CubeDock doesn’t know their colour: <span className="mono">{unknownTop.map(([n]) => n).join(", ")}</span>.</p>}
    {people && <p>Players: {people.online.length} online{people.running ? "" : " (server stopped)"}, {people.offline.length} with a saved position. {here.length ? `On this map: ${here.map((m) => `${m.name} ${m.online ? "online" : "offline"} at X ${m.x}, Z ${m.z}`).join("; ")}.` : "None in this dimension."}</p>}
    {people && people.notPollable.length > 0 && <p>◆ CubeDock can’t ask where these players are: {people.notPollable.join(", ")}.</p>}
    {people && people.unreadableFiles > 0 && <p>◆ {people.unreadableFiles} player file{people.unreadableFiles === 1 ? "" : "s"} couldn’t be read.</p>}
    {peopleErr && <p className="tone-bad">▲ Couldn’t read players: {peopleErr}</p>}
    {people && people.online.length > 0 && <p className="muted">Online positions come from the running server, asked every few seconds. Offline positions are where each player was when the server last saved their file.</p>}
    {mode === "seed" && seedL.info && <>
      <p><b>Seed prediction</b>{seedL.info.seed ? <> for seed <span className="mono">{seedL.info.seed}</span></> : null} (Minecraft {seedL.info.version}). These are predictions from the seed, made by cubiomes (MIT), not the real world.</p>
      {seedL.why && <p className="tone-warn">◆ {seedL.why}</p>}
      {seedL.info.cautions.map((c) => <p key={c}>◆ {c}</p>)}
      {seedL.found.length > 0 && <p>Predicted here: {seedL.found.slice(0, 20).map((f) => `${f.label} at X ${f.x}, Z ${f.z}`).join("; ")}{seedL.found.length > 20 ? ` and ${seedL.found.length - 20} more` : ""}.</p>}
      {dim === "overworld" && seedL.spawn && <p>Predicted world spawn: X {seedL.spawn[0]}, Z {seedL.spawn[1]} (can be a few blocks off). Nearest strongholds: {seedL.strongholds.slice(0, 3).map(([x, z]) => `X ${x}, Z ${z}`).join("; ")}.</p>}
    </>}
    {pins.length > 0 && <p>{pins.length} pin{pins.length === 1 ? "" : "s"}: {pins.map((p) => `${p.name} (X ${p.x}, Z ${p.z})`).join("; ")}.</p>}
  </>;

  return (
    <div className="stack-16" style={{ maxWidth: 1100 }}>
      {head}
      <div className="map-tools row wrap" role="toolbar" aria-label="Map controls">
        {dim === "nether" && <span className="tag" title="The Nether has a solid roof, so the map shows a slice">Slice from Y {info.netherSliceY}</span>}
        <div className="row" style={{ gap: 4 }}>
          <button className="btn sm icon" aria-label="Zoom out" title="Zoom out (−)" disabled={view.zoom === 0} onClick={() => zoom(-1)}><Minus size={14} /></button>
          <span className="small mono map-zoom">{zoomLabel(scale)}</span>
          <button className="btn sm icon" aria-label="Zoom in" title="Zoom in (+)" disabled={view.zoom === ZOOMS.length - 1} onClick={() => zoom(1)}><Plus size={14} /></button>
        </div>
        <form className="row map-go" onSubmit={(e) => { e.preventDefault(); const c = parseCoords(goText); if (!c) { setGoErr("Type two numbers, X and Z, like 100, -250."); return; } setGoErr(""); goTo(c.x, c.z); }}>
          <label className="row" style={{ gap: 6, alignItems: "center" }}><span className="small">Go to X, Z</span>
            <input ref={goRef} className="input mono" style={{ width: 150 }} value={goText} placeholder="100, -250" aria-invalid={!!goErr} aria-describedby={goErr ? "map-go-err" : undefined} onChange={(e) => { setGoText(e.target.value); if (goErr) setGoErr(""); }} /></label>
          <button className="btn sm" type="submit"><Crosshair size={13} />Go</button>
          <button className="btn sm ghost" type="button" onClick={() => goTo(0, 0, "0, 0")}>Centre on 0, 0</button>
        </form>
      </div>
      {goErr && <p id="map-go-err" className="small tone-bad">▲ {goErr}</p>}
      {mode === "seed" && <SeedTools L={seedL} dim={dim} nearKind={nearKind} setNearKind={setNearKind} onFind={findNearest} scale={scale} onAbout={() => setAbout(true)} />}

      <div ref={boxRef} className="map-view" tabIndex={0} role="application"
        aria-label={`Map of ${DIM_LABEL[dim]}. Centre X ${Math.floor(view.cx)}, Z ${Math.floor(view.cz)}. Arrow keys move, Shift moves further, plus and minus zoom, Home goes to 0, 0, Shift+F10 opens the menu.`}
        aria-describedby="map-summary"
        onKeyDown={onKey}
        onContextMenu={(e) => { const p = rel(e); menuAt(e, p.sx, p.sy); }}
        onPointerDown={(e) => { if (e.button !== 0) return; (e.target as Element).setPointerCapture?.(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, v: view, moved: false }; }}
        onPointerMove={(e) => {
          const p = rel(e); setHover(toWorld(view, size.w, size.h, p.sx, p.sy));
          const d = drag.current; if (!d) return;
          d.moved = true;
          const s0 = scaleOf(d.v); setView({ ...d.v, cx: d.v.cx - (e.clientX - d.x) / s0, cz: d.v.cz - (e.clientY - d.y) / s0 });
        }}
        onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} onPointerLeave={() => setHover(null)}>
        {mode === "seed" && <SeedTiles L={seedL} view={view} w={size.w} h={size.h} />}
        {mode === "seed" && <SeedMarks L={seedL} view={view} w={size.w} h={size.h} dim={dim} highlight={hl} />}
        {mode === "world" && info.regions.map((r) => {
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
        {here.map((m) => { const { sx, sy } = toScreen(view, size.w, size.h, m.x! + 0.5, m.z! + 0.5); return sx < -40 || sy < -40 || sx > size.w + 40 || sy > size.h + 40 ? null :
          <button key={m.key} className={`map-player${m.online ? " on" : ""}${m.stale ? " stale" : ""}${sel === m.key ? " sel" : ""}`} style={{ left: sx, top: sy }}
            aria-label={`${m.name}, ${m.online ? (m.stale ? "online, position may be out of date" : "online") : "offline, saved position"}`}
            onPointerDown={(e) => e.stopPropagation()} onClick={() => setSel(m.key)}>
            <span className="map-player-dot" aria-hidden>{m.online ? "●" : "○"}</span><span className="map-player-l">{m.name}</span>
          </button>; })}
        {selected && <MapPlayerPanel s={s} m={selected} now={now} others={(people?.online ?? []).map((p) => p.name).filter((n) => n !== selected.name)}
          onClose={() => { setSel(null); boxRef.current?.focus(); }} onCentre={() => showPlayer(selected)} dimLabel={(d) => { const k = dimOfId(d); return k ? DIM_LABEL[k] : d ?? "Not known"; }} />}
        <span className="map-cross" aria-hidden />
      </div>
      <div className="spread small" style={{ flexWrap: "wrap", gap: 8 }}>
        <span className="mono">{hover ? `X ${hover.x}, Z ${hover.z}` : `Centre X ${Math.floor(view.cx)}, Z ${Math.floor(view.cz)}`}{hover && biomeHere ? <span className="muted"> · {biomeHere.replace(/_/g, " ")} (predicted)</span> : null}</span>
        <span className="muted row" style={{ gap: 8 }}>
          {people && <span>{people.online.length} online · {people.offline.length} offline</span>}
          {drawing ? <span role="status">Drawing… {done.length} of {wanted.length || info.regions.length}</span> : <span>Right-click for players, pins and coordinates</span>}
          {(gaps > 0 || errors.length > 0) && <span className="tone-warn">◆ Some parts not drawn</span>}
          <button className="linkbtn" aria-expanded={about} onClick={() => setAbout(!about)}>About this map</button>
        </span>
      </div>
      <div id="map-summary" className="sr-only">{summary}</div>
      <p className="sr-only" role="status">{announce}</p>

      {pinEdit && <Modal title={pinEdit.pin ? "Rename pin" : "Add a pin"} onClose={() => setPinEdit(null)}
        footer={<><button className="btn" onClick={() => setPinEdit(null)}>Cancel</button><button className="btn primary" onClick={savePinEdit}>{pinEdit.pin ? "Save name" : "Add pin"}</button></>}>
        <form className="stack-12" onSubmit={(e) => { e.preventDefault(); savePinEdit(); }}>
          <label className="field"><span>Name</span><input className="input" data-autofocus maxLength={40} value={pinEdit.name} placeholder={pinEdit.pin?.name ?? `Pin ${pins.length + 1}`} onChange={(e) => setPinEdit({ ...pinEdit, name: e.target.value })} /></label>
          <p className="small muted">X {pinEdit.x}, Z {pinEdit.z} · {DIM_LABEL[dim]}</p>
        </form>
      </Modal>}

      {about && <section className="panel" aria-label="About this map" onKeyDown={(e) => { if (e.key === "Escape") setAbout(false); }}>
        <div className="panel-h"><h3>About this map</h3><button className="btn ghost sm icon" aria-label="Close about this map" onClick={() => setAbout(false)} autoFocus><X size={13} /></button></div>
        <div className="panel-b stack small" style={{ gap: 6 }}>
          <dl className="map-card-dl">
            <dt>Areas</dt><dd>{info.regions.length} saved · {done.length} drawn</dd>
            {gaps > 0 && <><dt>Not drawn</dt><dd title={[sum.unreadable && `${sum.unreadable} being saved or unreadable`, sum.tooOld && `${sum.tooOld} from before 1.18`, sum.unsupported && `${sum.unsupported} unsupported compression`].filter(Boolean).join(" · ")}>◆ {gaps} chunk{gaps === 1 ? "" : "s"}</dd></>}
            {unknown.size > 0 && <><dt>No colour</dt><dd>■ {unknown.size} block type{unknown.size === 1 ? "" : "s"} (grey)</dd></>}
            {people && <><dt>Players</dt><dd>{people.online.length} online · {people.offline.length} saved</dd></>}
            {mode === "seed" && seedL.info && <><dt>Prediction</dt><dd>Minecraft {seedL.info.version} · cubiomes (MIT)</dd>
              {seedL.info.seed && <><dt>Seed</dt><dd className="mono">{seedL.info.seed}</dd></>}</>}
          </dl>
          {errors.length > 0 && <Line tone="bad">{errors.length} area{errors.length === 1 ? "" : "s"} couldn’t be drawn: {errors[0].error}</Line>}
          {peopleErr && <Line tone="bad">Couldn’t read players: {peopleErr}</Line>}
          {people && people.notPollable.length > 0 && <Line tone="warn">Position unknown: {people.notPollable.join(", ")}</Line>}
          {mode === "seed" && seedL.why && <Line tone="warn">{seedL.why}</Line>}
          {mode === "seed" && seedL.info?.cautions.map((c) => <Line key={c} tone="warn">{c}</Line>)}
          <Explain><p className="muted" style={{ margin: 0 }}>Shows the world as last saved, so very recent changes may be missing. Colours are CubeDock’s own.</p></Explain>
          <div><button className="btn sm" onClick={clearCache} disabled={!info.cacheBytes}>Clear saved pictures ({fmtBytes(info.cacheBytes)})</button></div>
        </div>
      </section>}
    </div>
  );
}

function zoomLabel(s: number) { return s >= 1 ? `${s}×` : `1:${1 / s}`; }
