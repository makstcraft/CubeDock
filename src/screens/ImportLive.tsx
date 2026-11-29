// Real "Import an existing server": pick a folder or .zip, see what was found, copy it.
import { useState } from "react";
import { ExternalLink, FolderOpen, FileArchive } from "lucide-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useApp } from "../state";
import { Explain, Note, Tone } from "../components/ui";
import { api, api2, errText, fmtBytes, runJob, type ImportReport, type JobProgress } from "../api";
import { glyphPng } from "../icons/iconPng";

export function ImportLive() {
  const { go, toast, refresh } = useApp();
  const [rep, setRep] = useState<ImportReport | null>(null);
  const [checking, setChecking] = useState(false);
  const [eula, setEula] = useState(false);
  const [name, setName] = useState("");
  const [prog, setProg] = useState<JobProgress | null>(null);
  const [running, setRunning] = useState(false);
  const [err, setErr] = useState("");
  const [job, setJob] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const pick = async (zip: boolean) => {
    setErr("");
    const p = await openDialog(zip ? { multiple: false, filters: [{ name: "Zip archive", extensions: ["zip"] }], title: "Choose a server .zip" } : { directory: true, multiple: false, title: "Choose a server folder" });
    if (typeof p !== "string") return;
    setChecking(true);
    try { const r = await api2.importInspect(p); setRep(r); setName(r.name.slice(0, 40)); setEula(false); }
    catch (e) { setErr(errText(e)); } finally { setChecking(false); }
  };
  const start = async () => {
    if (!rep) return;
    setRunning(true); setErr("");
    try {
      const id = await runJob(async () => api2.importStart({ source: rep.source, name: name.trim() || rep.name, iconId: "stone", iconPng: Array.from(await glyphPng("stone")), eulaAccepted: eula || rep.eulaAccepted }), setProg, setJob);
      await refresh();
      toast("Server imported as a copy. Your original folder is unchanged.");
      if (id) go({ name: "server", id, tab: "overview" }); else go({ name: "home" });
    } catch (e) { const ae = e as { kind?: string }; setErr(ae?.kind === "cancelled" ? "Import cancelled. The partial copy was removed; your original folder is unchanged." : errText(e)); } finally { setRunning(false); setProg(null); setJob(null); setCancelling(false); }
  };
  const worldSize = rep?.worlds.reduce((a, w) => a + w[1], 0) ?? 0;
  return (
    <div className="scroll"><div className="page stack-16" style={{ maxWidth: 760 }}>
      <h1>Import an existing server</h1>
      <p className="muted">Point us to a folder that already has a Minecraft server in it. We copy nothing until you confirm, and we never change the original folder.</p>
      {!rep ? <div className="dropzone stack" style={{ placeItems: "center", textAlign: "center", padding: 28 }}>
          <b>Choose a server folder or .zip</b><span className="small muted">We copy it; the original is never changed.</span>
          <div className="row"><button className="btn" disabled={checking} onClick={() => pick(false)}><FolderOpen size={14} />{checking ? "Checking…" : "Choose folder…"}</button><button className="btn" disabled={checking} onClick={() => pick(true)}><FileArchive size={14} />Choose .zip…</button></div>
        </div> : (
        <div className="panel"><div className="panel-h"><span className="mono small" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{rep.source}</span><button className="btn ghost sm" disabled={running} onClick={() => setRep(null)}>Choose another folder</button></div>
          <div className="panel-b stack-12">
            <dl className="kv">
              <dt>Detected</dt><dd>{rep.software}{rep.version ? ` ${rep.version}` : ""} {rep.supported ? <Tone tone="ok">recognised</Tone> : <Tone tone="bad">can’t import yet</Tone>}</dd>
              <dt>World</dt><dd>{rep.worlds.length ? `${rep.worlds.map((w) => w[0]).join(", ")} (${fmtBytes(worldSize)})` : "None found"}</dd>
              <dt>Plugins</dt><dd>{rep.plugins} found{rep.mods ? ` · ${rep.mods} mods` : ""}</dd>
              <dt>Size</dt><dd>{fmtBytes(rep.size)} to copy</dd>
              <dt>EULA</dt><dd>{rep.eulaAccepted ? <Tone tone="ok">Already accepted in this folder</Tone> : <Tone tone="warn">Not accepted in this folder — you’ll be asked</Tone>}</dd>
              <dt>Port</dt><dd className="mono">{rep.newPort ? `${rep.port ?? "none"} is taken → will use ${rep.newPort}` : rep.port}</dd>
              <dt>Server file</dt><dd>A fresh, verified {rep.software} file is downloaded. The old one is kept as server.jar.imported-old.</dd>
            </dl>
            {rep.problems.map((p) => <Note key={p} tone={rep.supported ? "warn" : "bad"}>{p}</Note>)}
            {rep.supported && <>
              <label className="field" style={{ maxWidth: 420 }}><span>Name in CubeDock</span><input className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /></label>
              {!rep.eulaAccepted && <>
                <a href="https://aka.ms/MinecraftEULA" className="row" style={{ gap: 4 }} onClick={(e) => { e.preventDefault(); api.openLink("eula").catch((er) => toast(errText(er), "bad")); }}>Read the Minecraft EULA <ExternalLink size={13} /></a>
                <label className="check box"><input type="checkbox" checked={eula} onChange={(e) => setEula(e.target.checked)} /><span><strong>I have read and agree to the Minecraft EULA</strong><br /><span className="muted small">We write <code className="mono">eula=true</code> in the copy only after you tick this.</span></span></label>
              </>}
            </>}
            <Explain><p className="small muted" style={{ margin: 0 }}>Archives are checked for unsafe paths before extracting. Links inside folders are skipped.</p></Explain>
            {prog && <div className="stack"><div className="progress" role="progressbar" aria-label="Import progress" aria-valuemin={0} aria-valuemax={prog.steps.length} aria-valuenow={prog.step}><span style={{ ["--p" as string]: (prog.step + (prog.total && prog.done != null ? prog.done / prog.total : 0)) / prog.steps.length }} /></div><span className="small muted">{prog.steps[prog.step]}{prog.total && prog.done != null ? ` · ${fmtBytes(prog.done)} / ${fmtBytes(prog.total)}` : ""}</span></div>}
            {err && <p className="small tone-bad" role="alert">▲ {err}</p>}
            <div className="row"><button className="btn primary" disabled={!rep.supported || running || (!rep.eulaAccepted && !eula)} onClick={start}>{running ? "Importing…" : "Import as a copy"}</button>{running ? <button className="btn" disabled={!job || cancelling} aria-busy={cancelling} title={!job ? "Starting the import…" : undefined} onClick={() => { if (!job) return; setCancelling(true); api.cancelJob(job).then((ok) => { if (!ok) setCancelling(false); }).catch(() => setCancelling(false)); }}>{cancelling ? "Cancelling…" : "Cancel import"}</button> : <button className="btn" onClick={() => go({ name: "home" })}>Cancel</button>}</div>
          </div></div>)}
      {err && !rep && <p className="small tone-bad" role="alert">▲ {err}</p>}
    </div></div>
  );
}
