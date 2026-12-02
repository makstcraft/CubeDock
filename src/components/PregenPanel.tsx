// Built-in pre-generator (powered by Chunky). The owner never types a command.
// Phase 3D redesign: one focal number (percent), status as glyph + word in the header, the main
// action beside the number, facts as a labelled list, typed values checked instead of silently
// changed, and the reason shown in text whenever Start can't be used.
import { useEffect, useState } from "react";
import { Pause, Play, Square, Zap } from "lucide-react";
import { api, api3, api4, errText, fmtBytes, runJob, type PregenView } from "../api";
import { useApp } from "../state";
import { Explain, Line, Note, Seg } from "./ui";
import { PregenGrid } from "./PregenGrid";
import type { Server } from "../data/types";

const CHUNKY = "fALzjamp";
const PRESETS = { small: 1000, medium: 2500, large: 5000 } as const;
const fmtEta = (s: number | null | undefined) => s == null ? "Not available" : s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`;
const chunks = (shape: string, r: number) => shape === "circle" ? Math.ceil(Math.PI * (r / 16) ** 2) : Math.ceil((2 * r) / 16) ** 2;

const DIM_NAME: Record<string, string> = { overworld: "Overworld", nether: "Nether", end: "The End" };
/** "minecraft:the_nether" or a folder name → a name people know. */
const worldName = (job: { dim: string; world: string }) => DIM_NAME[job.dim] ?? job.world;

type StatusKey = "running" | "paused" | "starting" | "continuing" | "cancelling" | "waiting" | "done" | "failed" | "cancelled" | "ready" | "off";
const STATUS: Record<StatusKey, { glyph: string; word: string; tone: "ok" | "warn" | "bad" | "info" | "idle" }> = {
  running: { glyph: "◐", word: "Generating", tone: "info" }, paused: { glyph: "‖", word: "Paused", tone: "warn" },
  starting: { glyph: "◌", word: "Starting…", tone: "idle" }, continuing: { glyph: "◌", word: "Resuming…", tone: "idle" },
  cancelling: { glyph: "◌", word: "Cancelling…", tone: "idle" }, waiting: { glyph: "◌", word: "Waiting for the server", tone: "idle" },
  done: { glyph: "✓", word: "Finished", tone: "ok" }, failed: { glyph: "▲", word: "Stopped with a problem", tone: "bad" },
  cancelled: { glyph: "✕", word: "Cancelled", tone: "idle" }, ready: { glyph: "●", word: "Ready to start", tone: "idle" }, off: { glyph: "■", word: "Server is off", tone: "idle" },
};

export function PregenPanel({ s }: { s: Server }) {
  const { toast, confirm } = useApp();
  const [v, setV] = useState<PregenView | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [dim, setDim] = useState<"overworld" | "nether" | "end">("overworld");
  const [shape, setShape] = useState<"square" | "circle">("square");
  const [preset, setPreset] = useState<"small" | "medium" | "large" | "custom">("small");
  // Typed text is kept as typed; it is checked, not silently changed while typing.
  const [customText, setCustomText] = useState("3000");
  const [cxText, setCxText] = useState("0"); const [czText, setCzText] = useState("0");
  const [busy, setBusy] = useState<string | null>(null);
  const load = () => api4.pregenGet(s.id).then((x) => { setV(x); setLoadErr(""); }).catch((e) => setLoadErr(errText(e)));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); const t = setInterval(load, 2000); return () => clearInterval(t); }, [s.id]);
  const head = (st: StatusKey | null) => <div className="panel-h"><h3 id="pregen-h">Pre-generate the world</h3>
    {st && <span className={`status tone-${STATUS[st].tone}`}><span aria-hidden className="g">{STATUS[st].glyph}</span> {STATUS[st].word}</span>}</div>;
  if (!v) return <section className="panel" aria-labelledby="pregen-h">{head(null)}<div className="panel-b">
    {loadErr ? <Note tone="bad" title="Couldn’t read the pre-generator’s state">{loadErr} It tries again every 2 seconds.</Note>
      : <div className="skeleton" style={{ height: 120 }} aria-label="Loading pre-generation" />}</div></section>;

  const radiusNum = Number(customText);
  const radiusErr = preset !== "custom" ? "" : !/^\d+$/.test(customText.trim()) ? "Type a whole number of blocks, for example 3000." : radiusNum < 16 || radiusNum > 100000 ? "Choose between 16 and 100,000 blocks." : "";
  const cx = Number(cxText), cz = Number(czText);
  const centreErr = !/^-?\d+$/.test(cxText.trim()) || !/^-?\d+$/.test(czText.trim()) ? "Centre X and Z must be whole numbers, for example 0 and 0." : "";
  const radius = preset === "custom" ? (radiusErr ? 0 : radiusNum) : PRESETS[preset];
  const n = radius ? chunks(shape, radius) : 0;
  const est: [number, number] = [n * 3000, n * 10000];
  const live = v.live;
  const hs = v.history?.samples ?? [];
  const lastS = hs.length ? hs[hs.length - 1] : null;
  // After an app restart the live report is gone: show the last real report, labelled by its age.
  const p = live.progress ?? (lastS && v.job && v.history.world === v.job.world ? { world: v.job.world, chunks: lastS.chunks, percent: lastS.pct, etaSecs: null, rate: null } : null);
  const active = ["running", "starting", "continuing", "paused", "saved", "stopped", "cancelling"].includes(live.status) && !!v.job;
  const ended = ["done", "cancelled", "failed"].includes(live.status) && !!v.job;
  const st: StatusKey = ended ? (live.status as StatusKey)
    : active ? (["running", "paused", "starting", "continuing", "cancelling"].includes(live.status) ? live.status as StatusKey : "waiting")
    : v.running ? "ready" : "off";
  const lowDisk = v.free != null && n > 0 && v.free < est[1] + 2e9;
  const startBlock = !v.running ? "Start the server first: Chunky runs inside it." : radiusErr || centreErr ? "Fix the values marked ▲ first." : lowDisk ? "Not enough free disk space for this size." : "";

  const install = async () => {
    try {
      const plan = await api3.modsPlan(s.id, CHUNKY);
      confirm({ title: "Add the pre-generator?", action: "Back up and install",
        body: <div className="stack-12"><p>Pre-generation is powered by <b>Chunky</b>, a free tool by pop4959 (GPL-3.0 licence). We install the official {plan.items[0].title} {plan.items[0].versionNumber} from Modrinth, checked with its sha512, after a backup. You never need to type its commands.</p>
          <p className="muted">It loads when the server next starts.{s.status === "running" ? s.playersOnline ? ` ${s.playersOnline} player${s.playersOnline === 1 ? " is" : "s are"} online: restarting disconnects them, so pick a quiet moment.` : " You can restart from this panel afterwards." : ""}</p></div>,
        onConfirm: async () => { setBusy("Installing Chunky…"); try { await runJob(() => api3.modsInstall(s.id, CHUNKY)); toast("Chunky installed. It loads at the next start."); } catch (e) { toast(errText(e), "bad"); } finally { setBusy(null); load(); } } });
    } catch (e) { toast(errText(e), "bad"); }
  };
  const start = () => confirm({ title: "Start pre-generating?", action: "Back up and start",
    body: <div className="stack-12"><p>{shape === "circle" ? "A circle" : "A square"} of radius {radius.toLocaleString()} blocks around {cx}, {cz} in the {DIM_NAME[dim]}: about {n.toLocaleString()} chunks.</p>
      <p><b>Estimated</b> disk use: {fmtBytes(est[0])} to {fmtBytes(est[1])} (an estimate; real use depends on the terrain).{v.free != null ? ` ${fmtBytes(v.free)} free.` : ""}</p>
      <p className="muted">The server works harder while this runs, so players may notice lag. A backup of the world is made first, and your PC won’t go to sleep until it finishes.</p></div>,
    onConfirm: async () => { setBusy("Backing up…"); try { await runJob(() => api4.pregenStart(s.id, dim, shape, cx, cz, radius), (pr) => setBusy(`${pr.steps[pr.step]}…`)); } catch (e) { toast(errText(e), "bad"); } finally { setBusy(null); load(); } } });
  const ctl = (a: "pause" | "continue" | "cancel") => {
    const go = () => api4.pregenControl(s.id, a).then(load).catch((e) => toast(errText(e), "bad"));
    if (a === "cancel") confirm({ title: "Cancel pre-generation?", danger: true, action: "Cancel it", body: <p>Chunky stops and forgets this task; it can’t be continued later. Chunks already generated stay in the world.</p>, onConfirm: go });
    else go();
  };
  const ago = lastS ? Math.max(0, v.now - lastS.t) : null;
  // Everything the picture and the hidden numbers mean, as one sentence for screen readers.
  const summary = !v.job || !p ? "" : [
    `${worldName(v.job)}, ${v.job.shape} of radius ${v.job.radius.toLocaleString()} blocks around ${v.job.cx}, ${v.job.cz}.`,
    `${p.percent.toFixed(1)} percent, ${p.chunks.toLocaleString()} chunks processed.`,
    p.rate != null ? `${p.rate.toFixed(1)} chunks per second.` : "",
    live.status === "done" ? "Finished." : p.etaSecs != null ? `About ${fmtEta(p.etaSecs)} left.` : "",
    live.progress && !ended ? "Last report just now." : ago != null ? `Last report ${fmtEta(ago)} ago.` : "",
    "The picture fills a region only after Chunky has certainly finished it.",
  ].filter(Boolean).join(" ");

  return (
    <section className="panel pregen" aria-labelledby="pregen-h">{head(st)}
      <div className="panel-b stack-16">
        <p className="muted"><Explain>Generates terrain ahead of time so exploring doesn’t lag later. </Explain><span className="faint">Powered by Chunky (pop4959, GPL-3.0).</span></p>
        {!v.supported ? <Line tone="info">Not available for this server: {v.reason}</Line>
        : !v.installed ? <div className="row wrap"><button className="btn primary" disabled={!!busy} onClick={install}><Zap size={14} aria-hidden />{busy ?? "Set up pre-generation…"}</button><span className="small muted">Adds Chunky after you confirm. Nothing is installed until then.</span></div>
        : <>
          {!v.running && !ended && <Line tone="info">Start the server to pre-generate. An interrupted run continues by itself.</Line>}
          {(active || ended) && v.job && <div className="pg-job stack-12">
            <div className="pg-head">
              <div>{p && <div className="pg-big num" aria-hidden>{`${p.percent.toFixed(1)}%`}</div>}
                {p && !ended && <div className="muted num" aria-hidden>{p.etaSecs != null ? `About ${fmtEta(p.etaSecs)} left` : "Time left not reported"}</div>}</div>
              {active && <div className="row wrap">
                {live.status === "paused" ? <button className="btn primary" disabled={!v.running} onClick={() => ctl("continue")}><Play size={14} aria-hidden />Resume</button>
                  : <button className="btn" disabled={!v.running || live.status !== "running"} onClick={() => ctl("pause")}><Pause size={14} aria-hidden />Pause</button>}
                <button className="btn danger" disabled={!v.running || live.status === "cancelling"} onClick={() => ctl("cancel")}><Square size={14} aria-hidden />Cancel…</button>
              </div>}
            </div>
            {p ? <>
              <div className="sr-only" role="progressbar" aria-label="Pre-generation progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p.percent)} aria-valuetext={`${p.percent.toFixed(1)} percent`} />
              <PregenGrid key={`${v.job.world}|${v.job.cx}|${v.job.cz}|${v.job.radius}`} cx={v.job.cx} cz={v.job.cz} radius={v.job.radius} shape={v.job.shape}
                processed={p.chunks} finished={live.status === "done"} current={live.progress?.current ?? null} live={live.status === "running"} summary={summary} />
              <p className="sr-only">{summary}</p>
            </> : <p className="muted">Waiting for Chunky’s first progress report…</p>}
            {ended && (live.status === "done" ? <Note tone="ok">Finished{p ? `: ${p.chunks.toLocaleString()} chunks in the ${worldName(v.job)}` : ""}.</Note>
              : <Note tone={live.status === "failed" ? "bad" : "info"} title={live.status === "failed" ? "Pre-generation stopped" : "Cancelled"}>{live.message ?? (live.status === "failed" ? "Chunky stopped without saying why." : "You cancelled this task.")}</Note>)}
            {v.awake && <Explain><p className="small muted">Keeping this PC awake while it runs.</p></Explain>}
            {ended && <div className="row wrap"><button className="btn" onClick={() => api4.pregenClear(s.id).then(load).catch((e) => toast(errText(e), "bad"))}>Clear this job</button><Explain><span className="small muted">Removes the app’s record only. The world is not changed.</span></Explain></div>}
          </div>}
          {live.message && live.status === "conflict" && <Note tone="warn"><div className="stack"><span>{live.message}</span><div className="row"><button className="btn sm" onClick={() => ctl("continue")}>Continue it</button><button className="btn sm danger" onClick={() => ctl("cancel")}>Cancel it</button></div></div></Note>}
          {!active && <fieldset className="pg-form stack-12"><legend className="pg-legend-h">{ended ? "Start another area" : "Choose an area"}</legend>
            <div className="row wrap" style={{ gap: 16 }}>
              <div className="field"><span style={{ fontWeight: 500 }}>Dimension</span><Seg label="Dimension" value={dim} onChange={setDim} options={[{ v: "overworld", l: "Overworld" }, { v: "nether", l: "Nether" }, { v: "end", l: "The End" }]} /></div>
              <div className="field"><span style={{ fontWeight: 500 }}>Shape</span><Seg label="Shape" value={shape} onChange={setShape} options={[{ v: "square", l: "Square" }, { v: "circle", l: "Circle" }]} /></div>
            </div>
            <div className="field"><span style={{ fontWeight: 500 }}>Size (radius in blocks)</span><Seg label="Size" value={preset} onChange={setPreset} options={[{ v: "small", l: "Small · 1,000" }, { v: "medium", l: "Medium · 2,500" }, { v: "large", l: "Large · 5,000" }, { v: "custom", l: "Custom" }]} /></div>
            {preset === "custom" && <label className="field" style={{ maxWidth: 260 }}><span>Radius in blocks</span><input className="input num" inputMode="numeric" value={customText} aria-invalid={!!radiusErr} aria-describedby={radiusErr ? "pg-r-err" : undefined} onChange={(e) => setCustomText(e.target.value)} />
              {radiusErr && <span id="pg-r-err" className="small tone-bad">▲ {radiusErr}</span>}</label>}
            <div className="row wrap"><label className="field" style={{ maxWidth: 160 }}><span>Centre X</span><input className="input num" inputMode="numeric" value={cxText} aria-invalid={!!centreErr} aria-describedby="pg-c-hint" onChange={(e) => setCxText(e.target.value)} /></label>
              <label className="field" style={{ maxWidth: 160 }}><span>Centre Z</span><input className="input num" inputMode="numeric" value={czText} aria-invalid={!!centreErr} aria-describedby="pg-c-hint" onChange={(e) => setCzText(e.target.value)} /></label>
              {centreErr ? <span id="pg-c-hint" className="small tone-bad">▲ {centreErr}</span> : <Explain><span id="pg-c-hint" className="small muted">0, 0 is the usual world spawn area.</span></Explain>}</div>
            {n > 0 && <p>About <b className="num">{n.toLocaleString()}</b> chunks · <b>estimated</b> disk use {fmtBytes(est[0])}–{fmtBytes(est[1])}{v.free != null ? ` · ${fmtBytes(v.free)} free` : ""}</p>}
            {lowDisk && <Note tone="bad">Not enough free disk space for this size. Choose a smaller size or free some space.</Note>}
            <div className="row wrap"><button className="btn primary" disabled={!!startBlock || !!busy} title={startBlock ?? undefined} aria-describedby={startBlock ? "pg-why" : undefined} onClick={start}><Play size={14} aria-hidden />{busy ?? "Back up and start"}</button>
              {!v.running && <button className="btn" onClick={() => api.start(s.id).catch((e) => toast(errText(e), "bad"))}>Start the server</button>}
              {/* Outside Noob mode the reason stays for screen readers and as the button's tooltip. */}
              {startBlock && <Explain sr><span id="pg-why" className="small muted">Why “Back up and start” is off: {startBlock}</span></Explain>}</div>
          </fieldset>}
        </>}
      </div>
    </section>
  );
}
