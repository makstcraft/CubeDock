// Per-server notifications: Windows alerts for joins, leaves and crashes.
import { useEffect, useState } from "react";
import { Bell } from "lucide-react";
import { api7, errText, type NotifySettings } from "../api";
import { useApp } from "../state";
import { Explain, Note, Toggle } from "./ui";
import type { Server } from "../data/types";

type Ev = "joins" | "leaves" | "crashes";
const EVENTS: { k: Ev; l: string }[] = [{ k: "joins", l: "Player joins" }, { k: "leaves", l: "Player leaves" }, { k: "crashes", l: "Server crashes" }];

export function NotifyPanel({ s }: { s: Server }) {
  const { toast } = useApp();
  const [st, setSt] = useState<NotifySettings | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [busy, setBusy] = useState(false);
  const load = () => api7.get(s.id).then(setSt).catch((e) => setLoadErr(errText(e)));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [s.id]);
  if (!st && loadErr) return <Note tone="bad" title="Couldn’t load notifications">{loadErr}</Note>;
  if (!st) return <div className="skeleton" style={{ height: 56 }} aria-label="Loading notifications" />;
  const set = (n: NotifySettings) => api7.set(s.id, n).then(load).catch((e) => toast(errText(e), "bad"));
  const test = async () => { setBusy(true); try { await api7.test(s.id); toast("Test alert sent. Check the bottom-right of the screen."); } catch (e) { toast(errText(e), "bad"); } finally { setBusy(false); } };

  return (
    <section className="stack-12" aria-label="Notifications">
      <div className="spread wrap"><div><h3>Windows alerts</h3><Explain><div className="small muted">Pop-ups while CubeDock runs, also from the tray.</div></Explain></div>
        <div className="row"><button className="btn ghost sm" disabled={busy} onClick={test}><Bell size={12} />Test</button><Toggle on={st.windows} onChange={(b) => set({ ...st, windows: b })} label="Windows alerts" /></div></div>
      <div className="row wrap">{EVENTS.map((e) =>
        <label key={e.k} className="row small"><input type="checkbox" disabled={!st.windows} checked={st.windowsEvents[e.k]} onChange={(x) => set({ ...st, windowsEvents: { ...st.windowsEvents, [e.k]: x.target.checked } })} />{e.l}</label>)}</div>
    </section>
  );
}
