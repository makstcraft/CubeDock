// Offers to download a server's missing Java when Start finds it gone. Nothing downloads until the
// user clicks; Cancel changes nothing. Uses the same official Eclipse Temurin builds as creating a server.
import { useEffect, useRef, useState } from "react";
import { apiJava, errText, fmtBytes, runJob, setJavaGate, type JobProgress } from "../api";
import { useApp } from "../state";
import { Modal } from "./ui";

type Ask = { id: string; message: string; resolve: (ok: boolean) => void };

export function JavaGate() {
  const { servers, toast, setStatus } = useApp();
  const setStatusRef = useRef(setStatus);
  setStatusRef.current = setStatus;
  const [queue, setQueue] = useState<Ask[]>([]);
  const [busy, setBusy] = useState(false);
  const [prog, setProg] = useState<JobProgress | null>(null);
  const [err, setErr] = useState("");
  const cur = queue[0];
  // Numbers come only while downloading; after some bytes arrived, no numbers means unpacking.
  const sawBytes = useRef(false);

  useEffect(() => {
    setJavaGate((id, message) => new Promise<boolean>((resolve) => { setStatusRef.current(id, "stopped"); setQueue((q) => [...q, { id, message, resolve }]); }));
    return () => setJavaGate(null);
  }, []);
  useEffect(() => { setErr(""); setProg(null); }, [cur]);

  if (!cur) return null;
  const s = servers.find((x) => x.id === cur.id);
  const name = s?.name ?? "This server";
  const done = (ok: boolean) => { cur.resolve(ok); setQueue((q) => q.slice(1)); };
  const repair = async () => {
    setBusy(true); setErr("");
    try { await runJob(() => apiJava.repair(cur.id), setProg); setStatus(cur.id, "starting"); done(true); }
    catch (e) { setErr(errText(e)); toast(errText(e), "bad"); }
    finally { setBusy(false); }
  };
  const pct = prog?.done != null && prog.total ? Math.round((prog.done / prog.total) * 100) : null;
  if (pct != null) sawBytes.current = true;
  if (!busy) sawBytes.current = false;

  return (
    <Modal title={`Java is missing for ${name}`} onClose={() => { if (!busy) done(false); }}
      footer={<>
        <button className="btn" disabled={busy} onClick={() => done(false)}>Cancel</button>
        <button className="btn primary" disabled={busy} onClick={repair}>{busy ? "Downloading…" : err ? "Try again" : "Download Java and start"}</button>
      </>}>
      <div className="stack-12">
        <p>{cur.message}</p>
        <p className="small">CubeDock downloads the official Eclipse Temurin build from adoptium.net, like when the server was created. It’s private to CubeDock; your system Java isn’t changed. Your server and world aren’t touched.</p>
        {busy && <div className="stack" role="status" aria-live="polite">
          <progress max={100} value={pct ?? undefined} aria-label="Java download" style={{ width: "100%" }} />
          <span className="small muted">{prog?.done != null && prog.total ? `${fmtBytes(prog.done)} of ${fmtBytes(prog.total)}` : sawBytes.current ? "Unpacking Java…" : "Starting the download…"}</span>
        </div>}
        {err && <p className="small" role="alert">Couldn’t download Java: {err}</p>}
      </div>
    </Modal>
  );
}
