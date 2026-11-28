// Asks for the Minecraft EULA when Start finds it isn't accepted. The box starts unticked and
// nothing is written until the user ticks it and clicks the button. Cancel changes nothing.
import { useEffect, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import { api, apiEula, errText, setEulaGate, type EulaState } from "../api";
import { useApp } from "../state";
import { Modal } from "./ui";

type Ask = { id: string; resolve: (ok: boolean) => void };

export function EulaGate() {
  const { servers, toast, setStatus } = useApp();
  const setStatusRef = useRef(setStatus);
  setStatusRef.current = setStatus;
  const [queue, setQueue] = useState<Ask[]>([]);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [st, setSt] = useState<EulaState | null>(null);
  const cur = queue[0];
  const curRef = useRef(cur);
  curRef.current = cur;

  useEffect(() => {
    // While asking, the server isn't starting: show it as stopped, not "Starting…".
    setEulaGate((id) => new Promise<boolean>((resolve) => { setStatusRef.current(id, "stopped"); setQueue((q) => [...q, { id, resolve }]); }));
    return () => setEulaGate(null);
  }, []);
  // Each new question starts unticked.
  useEffect(() => {
    setAgree(false); setSt(null);
    if (cur) apiEula.status(cur.id).then(setSt).catch(() => setSt(null));
  }, [cur]);

  if (!cur) return null;
  const name = servers.find((s) => s.id === cur.id)?.name ?? "This server";
  const done = (ok: boolean) => { cur.resolve(ok); setQueue((q) => q.slice(1)); };
  const accept = async () => {
    if (!agree || busy) return;
    setBusy(true);
    try { await apiEula.accept(cur.id, agree); setStatus(cur.id, "starting"); done(true); }
    catch (e) { toast(errText(e), "bad"); }
    finally { setBusy(false); }
  };
  const mismatch = st && st.record && st.needsFile && !st.file
    ? "CubeDock has your earlier agreement, but this server’s eula.txt doesn’t say accepted (it may have been edited or replaced)."
    : st && !st.record && st.file
      ? "This server’s eula.txt says accepted, but it wasn’t confirmed in CubeDock."
      : null;

  return (
    <Modal title={`Accept the Minecraft EULA to start ${name}`} onClose={() => done(false)}
      footer={<>
        <span className="small muted" style={{ marginRight: "auto" }}>{agree ? "" : "Tick the box to continue."}</span>
        <button className="btn" onClick={() => done(false)}>Cancel</button>
        <button className="btn primary" disabled={!agree || busy} onClick={accept}>{busy ? "Saving…" : "Accept and start"}</button>
      </>}>
      <div className="stack-12">
        <p><b>{name}</b> can’t start yet. Mojang requires everyone who runs a Minecraft server to agree to the Minecraft End User License Agreement (EULA). It covers, for example, that you can’t sell gameplay advantages.</p>
        {mismatch && <p className="small">{mismatch}</p>}
        <a href="https://aka.ms/MinecraftEULA" target="_blank" rel="noreferrer" className="row" style={{ gap: 4 }}
          onClick={(e) => { e.preventDefault(); api.openLink("eula").catch((er) => toast(errText(er), "bad")); }} title="Opens in your web browser">
          Read the Minecraft EULA <ExternalLink size={13} />
        </a>
        <label className="check box"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          <span><strong>I have read and agree to the Minecraft EULA</strong><br />
            <span className="muted small">Only after you click “Accept and start”, CubeDock writes <code className="mono">eula=true</code> to this server’s eula.txt and records your agreement. Cancel changes nothing.</span></span>
        </label>
      </div>
    </Modal>
  );
}
