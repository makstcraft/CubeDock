// Crop, zoom and position an uploaded picture, then make the 64×64 PNG Minecraft needs.
import { useEffect, useRef, useState } from "react";
import { Explain, Seg } from "./ui";
import { clampCrop, cropPng, defaultCrop, drawCrop, type Crop, type LoadedImage } from "../icons/iconPng";

const VIEW = 224;

export function IconEditor({ img, name, onCancel, onDone }: { img: LoadedImage; name: string; onCancel: () => void; onDone: (png: Uint8Array, url: string) => void }) {
  const [c, setC] = useState<Crop>(() => defaultCrop(img));
  const [busy, setBusy] = useState(false);
  const big = useRef<HTMLCanvasElement>(null);
  const small = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; c: Crop } | null>(null);
  const minSide = Math.max(4, Math.min(img.w, img.h) / 8), maxSide = Math.max(img.w, img.h);
  // Slider 0..100 on a log scale: 0 = whole picture, 100 = 8× zoom.
  const toSlider = (side: number) => Math.round((Math.log(maxSide / side) / Math.log(maxSide / minSide)) * 100);
  const fromSlider = (v: number) => maxSide / Math.pow(maxSide / minSide, v / 100);
  const set = (n: Partial<Crop>) => setC((o) => clampCrop({ ...o, ...n }, img));

  useEffect(() => {
    const g = big.current?.getContext("2d"); if (g) drawCrop(g, img.bmp, c, VIEW);
    const s = small.current?.getContext("2d"); if (s) drawCrop(s, img.bmp, c, 64);
  }, [c, img]);

  const nudge = (e: React.KeyboardEvent) => {
    const step = (c.side / VIEW) * (e.shiftKey ? 16 : 4);
    const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (d[e.key]) { e.preventDefault(); set({ cx: c.cx + d[e.key][0], cy: c.cy + d[e.key][1] }); }
    else if (e.key === "+" || e.key === "=") { e.preventDefault(); set({ side: c.side / 1.15 }); }
    else if (e.key === "-") { e.preventDefault(); set({ side: c.side * 1.15 }); }
  };
  const save = async () => {
    setBusy(true);
    try { const png = await cropPng(img.bmp, c); onDone(png, URL.createObjectURL(new Blob([png as BlobPart], { type: "image/png" }))); }
    finally { setBusy(false); }
  };
  return (
    <section className="box stack-12" aria-labelledby="icon-edit-h" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } }}>
      <h3 id="icon-edit-h">Adjust server icon</h3>
      <div className="row wrap" style={{ alignItems: "flex-start", gap: 20 }}>
        <div className="stack">
          <canvas ref={big} width={VIEW} height={VIEW} className="icon-crop" tabIndex={0} role="img"
            aria-label="Icon crop area. Drag or use arrow keys to move, plus and minus to zoom."
            onKeyDown={nudge}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, c }; }}
            onPointerMove={(e) => { const d = drag.current; if (!d) return; const k = d.c.side / VIEW; set({ cx: d.c.cx - (e.clientX - d.x) * k, cy: d.c.cy - (e.clientY - d.y) * k }); }}
            onPointerUp={() => { drag.current = null; }}
            onWheel={(e) => set({ side: c.side * (e.deltaY > 0 ? 1.1 : 1 / 1.1) })} />
          <span className="small faint">Drag to move · scroll or + / − to zoom · {img.w}×{img.h} {img.kind.toUpperCase()}</span>
        </div>
        <div className="stack-12" style={{ minWidth: 220, flex: 1 }}>
          <label className="field"><span>Zoom</span><input type="range" min={0} max={100} value={toSlider(c.side)} onChange={(e) => set({ side: fromSlider(+e.target.value) })} aria-label="Zoom" /></label>
          <div className="field"><span style={{ fontWeight: 500 }}>Scaling</span>
            <Seg label="Scaling" value={c.smooth ? "smooth" : "pixel"} onChange={(v) => set({ smooth: v === "smooth" })} options={[{ v: "smooth", l: "Smooth (photos)" }, { v: "pixel", l: "Pixel art (sharp)" }]} />
          </div>
          <div className="row" style={{ gap: 6 }}>
            <button className="btn sm" onClick={() => set({ side: maxSide, cx: img.w / 2, cy: img.h / 2 })}>Fit whole picture</button>
            <button className="btn sm" onClick={() => set({ side: Math.min(img.w, img.h), cx: img.w / 2, cy: img.h / 2 })}>Fill square</button>
          </div>
          <p className="eyebrow">How it looks in Minecraft’s server list</p>
          <div className="mcpreview"><canvas ref={small} width={64} height={64} style={{ width: 48, height: 48, background: "#1a1a1a", imageRendering: c.smooth ? "auto" : "pixelated" }} aria-hidden />
            <div style={{ flex: 1 }}><div className="spread"><span>{name || "New Server"}</span></div><div className="motd">A Minecraft Server</div></div></div>
          <Explain><p className="small muted">Minecraft uses a 64×64 PNG. Your original picture is kept in the server’s folder so you can crop it again later.</p></Explain>
        </div>
      </div>
      <div className="row">
        <button className="btn primary" disabled={busy} onClick={save}>Use this icon</button>
        <button className="btn" onClick={onCancel}>Cancel</button>
        <button className="btn ghost" onClick={() => { setC(defaultCrop(img)); }}>Reset</button>
      </div>
    </section>
  );
}
