// Worlds tab: list worlds, switch, start a new one, import, export, reset one dimension.
import { useEffect, useRef, useState } from "react";
import { Download, FolderInput, Globe, RotateCcw, Upload } from "lucide-react";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { api, api2, api4, apiSeed, errText, fmtBytes, fmtDate, runJob, type WorldsView } from "../api";
import { loadSeed, parseSeed, saveSeed, type KnownSeed } from "../seed";
import { useApp } from "../state";
import { CopyBtn, Explain, Note, Tip, Tone } from "../components/ui";
import type { Server } from "../data/types";
import { PregenPanel } from "../components/PregenPanel";

const DIM_LABEL = { overworld: "Overworld", nether: "Nether", end: "The End" } as const;

export function WorldsLive({ s }: { s: Server }) {
  const { toast, confirm } = useApp();
  const [v, setV] = useState<WorldsView | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const load = () => api4.worldsList(s.id).then((x) => { setV(x); setErr(""); }).catch((e) => setErr(errText(e)));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [s.id, s.status]);

  if (err) return <Note tone="bad" title="Couldn’t read the worlds">{err}</Note>;
  if (!v) return <div className="skeleton" style={{ height: 160 }} />;
  if (!v.supported) return <Note tone="info" title="No worlds on a proxy">Velocity passes players on to other servers and has no world of its own.</Note>;
  const locked = !v.stopped || !!busy;
  const why = !v.stopped ? "Stop the server first" : undefined;

  const job = async (label: string, start: () => Promise<string>, done: string) => {
    setBusy(label);
    try { await runJob(start, (p) => setBusy(p.total ? `${label} ${Math.round(((p.done ?? 0) / p.total) * 100)}%` : `${p.steps[p.step]}…`)); toast(done); }
    catch (e) { toast(errText(e), "bad"); } finally { setBusy(null); load(); }
  };
  const switchTo = (name: string) => confirm({ title: `Use “${name}”?`, action: "Back up and switch",
    body: <div className="stack"><p>The server will load <b>{name}</b> at its next start. “{v.current}” stays in its folder, unchanged, and you can switch back any time.</p><p className="muted small">A backup is made first.</p></div>,
    onConfirm: () => { setBusy("Switching…"); api4.worldSwitch(s.id, name, null).then(() => toast(`Next start uses ${name}`)).catch((e) => toast(errText(e), "bad")).finally(() => { setBusy(null); load(); }); } });
  const newWorld = () => {
    const box = { name: "", seed: "" };
    confirm({ title: "Start a new world", action: "Back up and use new world",
      body: <NewWorldBody box={box} taken={v.worlds.map((w) => w.name)} current={v.current} />,
      onConfirm: () => { const n = box.name.trim(); if (!n) return; setBusy("Switching…"); api4.worldSwitch(s.id, n, box.seed.trim() || null).then(() => toast(`A new world “${n}” is made at the next start`)).catch((e) => toast(errText(e), "bad")).finally(() => { setBusy(null); load(); }); } });
  };
  const reset = async (world: string, dim: keyof typeof DIM_LABEL) => {
    let items: [string, number][];
    try { items = await api4.worldResetPreview(s.id, world, dim); } catch (e) { toast(errText(e), "bad"); return; }
    if (!items.length) { toast(`${DIM_LABEL[dim]} of ${world} hasn’t been generated yet, so there is nothing to reset.`, "info"); return; }
    confirm({ title: `Reset ${DIM_LABEL[dim]} of “${world}”?`, danger: true, action: "Back up and reset",
      body: <div className="stack-12"><p>Its terrain is removed and generates fresh from the same seed the next time players go there. <b>Builds and items left in {DIM_LABEL[dim]} are lost</b> (players keep what they carry).</p>
        <ul className="small mono" style={{ margin: 0, paddingLeft: 18 }}>{items.map(([p, n]) => <li key={p}>{p} · {fmtBytes(n)}</li>)}</ul>
        <p className="small muted">A full backup is made first, and the folders go to the Recycle Bin. Other dimensions, player data and settings stay.</p></div>,
      onConfirm: () => job("Resetting", () => api4.worldReset(s.id, world, dim), `${DIM_LABEL[dim]} reset. Backup made first.`) });
  };
  const importWorld = async (zip: boolean) => {
    const p = await openDialog(zip ? { multiple: false, filters: [{ name: "World .zip", extensions: ["zip"] }], title: "Choose a world .zip" } : { directory: true, multiple: false, title: "Choose a world folder" });
    if (typeof p !== "string") return;
    const base = (p.split(/[\\/]/).pop() ?? "world").replace(/\.zip$/i, "").replace(/[^A-Za-z0-9 _-]/g, "_").slice(0, 60) || "imported_world";
    let name = base; let k = 2;
    while (v.worlds.some((w) => w.name === name)) name = `${base}_${k++}`;
    job("Importing", () => api4.worldImport(s.id, p, name), `World added as “${name}”. Use it with “Use this world”.`);
  };
  const exportWorld = async (world: string) => {
    const dest = await saveDialog({ title: "Save the world as", defaultPath: `${world}.zip`, filters: [{ name: "Zip archive", extensions: ["zip"] }] });
    if (!dest) return;
    job("Exporting", () => api4.worldExport(s.id, world, dest), `Saved ${dest.split(/[\\/]/).pop()}`);
  };

  return (
    <div className="stack-16" style={{ maxWidth: 980 }}>
      <div className="spread" style={{ flexWrap: "wrap" }}><div><h2>Worlds</h2><p className="small muted">The server loads one world at a time. Others stay in their folders.</p></div>
        <div className="row wrap">
          <button className="btn" disabled={!!busy} onClick={() => importWorld(false)}><FolderInput size={13} />Import folder…</button>
          <button className="btn" disabled={!!busy} onClick={() => importWorld(true)}><Upload size={13} />Import .zip…</button>
          <button className="btn primary" disabled={locked} title={why} onClick={newWorld}><Globe size={13} />New world…</button>
        </div></div>
      {!v.stopped && <Note tone="info">The server is running. Stop it to switch, reset or export worlds. Importing works while it runs.</Note>}
      {busy && <p className="small muted" role="status">{busy}</p>}
      <WorldSeed s={s} world={v.current} />
      <PregenPanel s={s} />
      <Tip id="worlds">Resetting the Nether or End is a common way to get fresh resources without losing your main world.</Tip>
      {v.worlds.length === 0 && <div className="empty"><p>No world yet. The server makes “{v.current}” on its first start.</p></div>}
      {v.worlds.map((w) => (
        <section key={w.name} className="panel">
          <div className="panel-h"><div className="row wrap"><h3>{w.name}</h3>{w.current ? <Tone tone="ok">In use</Tone> : <span className="tag">Not in use</span>}<span className="small faint">{fmtBytes(w.size)} · {w.layout} layout</span></div>
            <div className="row">
              {!w.current && <button className="btn sm" disabled={locked} title={why} onClick={() => switchTo(w.name)}>Use this world</button>}
              <button className="btn sm" disabled={locked} title={why} onClick={() => exportWorld(w.name)}><Download size={12} />Export .zip…</button>
            </div></div>
          <table className="t"><tbody>
            {w.dims.map((d) => <tr key={d.dim}><td><b>{DIM_LABEL[d.dim]}</b><div className="small faint mono">{d.folder}</div></td><td className="num muted">{d.exists ? fmtBytes(d.size) : "Not generated yet"}</td>
              <td style={{ textAlign: "right" }}><button className="btn sm danger" disabled={locked || !d.exists} title={why ?? (!d.exists ? "Nothing to reset" : undefined)} onClick={() => reset(w.name, d.dim)}><RotateCcw size={12} />Reset…</button></td></tr>)}
          </tbody></table>
        </section>))}
    </div>
  );
}

function NewWorldBody({ box, taken, current }: { box: { name: string; seed: string }; taken: string[]; current: string }) {
  const [n, setN] = useState(""); const [sd, setSd] = useState("");
  const bad = n.trim() !== "" && (!/^[A-Za-z0-9 _-]{1,64}$/.test(n.trim()) || taken.includes(n.trim()));
  return (
    <div className="stack-12">
      <p>The server makes a brand-new world at its next start. “{current}” stays in its folder, unchanged.</p>
      <label className="field"><span>World name</span><input className="input" data-autofocus value={n} maxLength={64} onChange={(e) => { setN(e.target.value); box.name = e.target.value; }} aria-invalid={bad} />
        <span className={`hint ${bad ? "tone-bad" : ""}`}>{bad ? "Use letters, numbers, spaces, - and _, and a name not used yet." : "Letters, numbers, spaces, - and _."}</span></label>
      <label className="field"><span>Seed (optional)</span><input className="input mono" value={sd} maxLength={64} onChange={(e) => { setSd(e.target.value); box.seed = e.target.value; }} /><span className="hint">Leave empty for a random world.</span></label>
    </div>
  );
}

/** The world's real seed, as reported by the server (never guessed). */
function WorldSeed({ s, world }: { s: Server; world: string }) {
  const [known, setKnown] = useState<KnownSeed | null>(() => loadSeed(s.id, world));
  const [asked, setAsked] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "asking" | "noanswer">("idle");
  const sent = useRef(false);
  const running = s.status === "running";
  useEffect(() => { setKnown(loadSeed(s.id, world)); sent.current = false; }, [s.id, world]);
  useEffect(() => { api2.propsGet(s.id).then((p) => setAsked(p.entries.find((e) => e.key === "level-seed")?.value.trim() || null)).catch(() => {}); }, [s.id]);
  // The seed saved in the world's own files (works while stopped; the world must exist).
  const [fromFiles, setFromFiles] = useState<string | null>(null);
  useEffect(() => { apiSeed.info(s.id).then((i) => setFromFiles(i.seed)).catch(() => setFromFiles(null)); }, [s.id, world, s.status]);
  useEffect(() => {
    let alive = true;
    const found = (seed: string) => { saveSeed(s.id, world, seed); if (alive) { setKnown(loadSeed(s.id, world)); setState("idle"); } };
    (async () => {
      // An earlier answer in this session's log (or latest.log) counts only while this world is loaded.
      if (!running) return;
      const first = parseSeed(await api.log(s.id).catch(() => []));
      if (first) { found(first); return; }
      if (known || sent.current) return;
      sent.current = true; setState("asking");
      try { await api.send(s.id, "seed"); } catch { if (alive) setState("noanswer"); return; }
      for (let i = 0; i < 10 && alive; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        const seed = parseSeed(await api.log(s.id).catch(() => []));
        if (seed) { found(seed); return; }
      }
      if (alive) setState("noanswer");
    })();
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.id, world, running]);
  return (
    <section className="panel" aria-labelledby="seed-h"><div className="panel-h"><h3 id="seed-h">World seed</h3><span className="small muted">{world}</span></div>
      <div className="panel-b stack-12">
        {!known && fromFiles ? <div className="row wrap"><span className="mono" style={{ fontSize: 16 }}>{fromFiles}</span><CopyBtn text={fromFiles} label="Copy seed" small={false} />
            <span className="small muted">From the world’s saved files.</span></div>
          : known ? <div className="row wrap"><span className="mono" style={{ fontSize: 16 }}>{known.seed}</span><CopyBtn text={known.seed} label="Copy seed" small={false} />
            <span className="small muted">Reported by the server {fmtDate(Math.floor(known.at / 1000))}.</span></div>
          : state === "asking" ? <p className="muted" role="status">Asking the server for the seed…</p>
          : state === "noanswer" ? <Note tone="warn">The server didn’t report its seed. Some modded servers hide the <span className="mono">seed</span> command. Try again after the next start.</Note>
          : <p className="muted">Not known yet.<Explain>{running ? "" : " Start the server once and the app reads the seed from it (the server reports it with its seed command)."}</Explain></p>}
        {!known && asked && <p className="small muted">Seed asked for in setup: <span className="mono">{asked}</span>. It is shown above once the server confirms it.</p>}
        <Explain><p className="small muted">Changing the seed doesn’t change a world that already exists. To play on another seed, use “New world…” above: this world is kept.</p></Explain>
      </div></section>
  );
}
